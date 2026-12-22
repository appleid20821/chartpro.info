import fs from 'node:fs';
import os from 'node:os';

export interface ServerOptimizerHardwareInfo {
  logicalCores: number;
  cgroupCpuLimit: number | null;
  effectiveCores: number;
  recommendedWorkers: number;
  maxWorkers: number;
  cpuModel: string;
  totalMemoryMb: number;
  availableMemoryMb: number;
  sharedMemorySupported: boolean;
}

const HARD_MAX_WORKERS = 16;

function readCgroupCpuLimit(): number | null {
  try {
    // Linux cgroup v2: "/sys/fs/cgroup/cpu.max" -> "<quota> <period>" or "max <period>"
    if (fs.existsSync('/sys/fs/cgroup/cpu.max')) {
      const raw = fs.readFileSync('/sys/fs/cgroup/cpu.max', 'utf8').trim();
      const [quotaStr, periodStr] = raw.split(/\s+/);
      if (quotaStr && quotaStr !== 'max') {
        const quota = Number(quotaStr);
        const period = Number(periodStr || '100000');
        if (Number.isFinite(quota) && Number.isFinite(period) && quota > 0 && period > 0) {
          return Math.max(1, Math.floor(quota / period));
        }
      }
    }
  } catch {
    // ignore non-Linux or unreadable cgroup files
  }

  try {
    // Linux cgroup v1 fallback
    const quotaPath = '/sys/fs/cgroup/cpu/cpu.cfs_quota_us';
    const periodPath = '/sys/fs/cgroup/cpu/cpu.cfs_period_us';
    if (fs.existsSync(quotaPath) && fs.existsSync(periodPath)) {
      const quota = Number(fs.readFileSync(quotaPath, 'utf8').trim());
      const period = Number(fs.readFileSync(periodPath, 'utf8').trim());
      if (Number.isFinite(quota) && Number.isFinite(period) && quota > 0 && period > 0) {
        return Math.max(1, Math.floor(quota / period));
      }
    }
  } catch {
    // ignore
  }

  return null;
}

function readCgroupMemoryStats(): { limitMb: number | null; usedMb: number | null } {
  try {
    if (fs.existsSync('/sys/fs/cgroup/memory.max')) {
      const rawMax = fs.readFileSync('/sys/fs/cgroup/memory.max', 'utf8').trim();
      const limitBytes = rawMax !== 'max' ? Number(rawMax) : NaN;
      let usedMb: number | null = null;
      if (fs.existsSync('/sys/fs/cgroup/memory.current')) {
        const usedBytes = Number(fs.readFileSync('/sys/fs/cgroup/memory.current', 'utf8').trim());
        if (Number.isFinite(usedBytes) && usedBytes >= 0) {
          usedMb = Math.round(usedBytes / (1024 * 1024));
        }
      }
      if (Number.isFinite(limitBytes) && limitBytes > 0 && limitBytes < 1e15) {
        return { limitMb: Math.round(limitBytes / (1024 * 1024)), usedMb };
      }
    }
  } catch {
    // ignore
  }

  try {
    const limPath = '/sys/fs/cgroup/memory/memory.limit_in_bytes';
    const usagePath = '/sys/fs/cgroup/memory/memory.usage_in_bytes';
    if (fs.existsSync(limPath)) {
      const limitBytes = Number(fs.readFileSync(limPath, 'utf8').trim());
      let usedMb: number | null = null;
      if (fs.existsSync(usagePath)) {
        const usedBytes = Number(fs.readFileSync(usagePath, 'utf8').trim());
        if (Number.isFinite(usedBytes) && usedBytes >= 0) {
          usedMb = Math.round(usedBytes / (1024 * 1024));
        }
      }
      if (Number.isFinite(limitBytes) && limitBytes > 0 && limitBytes < 1e15) {
        return { limitMb: Math.round(limitBytes / (1024 * 1024)), usedMb };
      }
    }
  } catch {
    // ignore
  }

  return { limitMb: null, usedMb: null };
}

export function detectServerOptimizerHardware(): ServerOptimizerHardwareInfo {
  const cpus = os.cpus() || [];
  const rawParallel =
    typeof os.availableParallelism === 'function' ? os.availableParallelism() : cpus.length;
  const logicalCores = Math.max(1, rawParallel || cpus.length || 1);
  const cgroupCpuLimit = readCgroupCpuLimit();
  const effectiveCores = Math.max(
    1,
    cgroupCpuLimit !== null ? Math.min(logicalCores, cgroupCpuLimit) : logicalCores
  );

  const hostTotalMb = Math.max(256, Math.round(os.totalmem() / (1024 * 1024)));
  const hostFreeMb = Math.max(64, Math.round(os.freemem() / (1024 * 1024)));
  const cgMem = readCgroupMemoryStats();

  const totalMemoryMb =
    cgMem.limitMb !== null ? Math.min(hostTotalMb, cgMem.limitMb) : hostTotalMb;
  const availableMemoryMb =
    cgMem.limitMb !== null && cgMem.usedMb !== null
      ? Math.max(64, Math.min(hostFreeMb, cgMem.limitMb - cgMem.usedMb))
      : hostFreeMb;

  // Keep memory safe: each Node worker isolate uses ~60-85 MB (candles are shared zero-copy via SharedArrayBuffer)
  const memCappedWorkers = Math.max(1, Math.floor((totalMemoryMb - 200) / 90));

  // Auto-tuning rule:
  // - 1 core: 1 (single-threaded inline, zero IPC overhead)
  // - 2..4 cores: use ALL cores (main thread only coordinates IPC and uses <2% CPU)
  // - 5+ cores: leave 1 dedicated core for Express / WebSockets / live alerts
  const cpuTargetWorkers =
    effectiveCores <= 1
      ? 1
      : effectiveCores <= 4
        ? effectiveCores
        : effectiveCores - 1;

  const maxWorkers = Math.max(1, Math.min(HARD_MAX_WORKERS, effectiveCores, memCappedWorkers));
  const recommendedWorkers = Math.max(1, Math.min(maxWorkers, cpuTargetWorkers));
  const cpuModel = (cpus[0]?.model || 'Server CPU').trim().replace(/\s+/g, ' ').slice(0, 80);

  return {
    logicalCores,
    cgroupCpuLimit,
    effectiveCores,
    recommendedWorkers,
    maxWorkers,
    cpuModel,
    totalMemoryMb,
    availableMemoryMb,
    sharedMemorySupported: typeof SharedArrayBuffer === 'function',
  };
}

export function resolveJobWorkerCount(params: {
  hardware: ServerOptimizerHardwareInfo;
  totalPlannedTrials: number;
  candleCount: number;
  activeRunningJobs: number;
  requestedWorkers?: number | 'auto' | null;
}): number {
  const { hardware, totalPlannedTrials, candleCount, activeRunningJobs, requestedWorkers } = params;

  if (!hardware.sharedMemorySupported || hardware.maxWorkers <= 1) return 1;
  // Tiny jobs finish faster inline than spawning worker isolates
  if (totalPlannedTrials < 4) return 1;
  if (totalPlannedTrials < 12 && candleCount < 2_500) return 1;

  let desired: number;
  if (
    typeof requestedWorkers === 'number' &&
    Number.isFinite(requestedWorkers) &&
    requestedWorkers >= 1
  ) {
    desired = Math.min(hardware.maxWorkers, Math.floor(requestedWorkers));
  } else {
    desired = hardware.recommendedWorkers;
  }

  // Fairly split cores if multiple optimizer jobs are concurrently running
  const concurrent = Math.max(1, activeRunningJobs);
  if (concurrent > 1 && desired > 1) {
    desired = Math.max(1, Math.floor(desired / concurrent));
  }

  // Don't spawn more workers than useful batches
  const maxUseful = Math.max(1, Math.ceil(totalPlannedTrials / 2));
  return Math.max(1, Math.min(desired, maxUseful, hardware.maxWorkers));
}
