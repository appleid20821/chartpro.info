export interface DriveFileItem {
  id: string;
  name: string;
  createdTime: string;
  size?: string;
  mimeType?: string;
  isFullSite?: boolean;
}

export async function listDriveBackups(accessToken: string): Promise<DriveFileItem[]> {
  const query = encodeURIComponent(
    "(name contains 'ETHLab_Backup' or name contains 'ETHLab_FullBackup') and trashed = false"
  );
  const url = `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name,createdTime,size,mimeType)&orderBy=createdTime desc`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as any).error?.message || `Google Drive list failed: HTTP ${res.status}`);
  }
  const data = await res.json();
  const rawFiles = (data.files || []) as DriveFileItem[];
  return rawFiles.map((f) => ({
    ...f,
    isFullSite:
      f.name.toLowerCase().endsWith('.tar.gz') ||
      f.name.includes('ETHLab_FullBackup') ||
      f.mimeType === 'application/gzip',
  }));
}

export async function uploadBackupToDrive(
  accessToken: string,
  payload: any,
  label: string
): Promise<{ id: string; name: string }> {
  const dateStr = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `ETHLab_Backup_${dateStr}.json`;
  const metadata = {
    name: fileName,
    description: `ETHLab Data Backup: ${label}`,
    mimeType: 'application/json',
  };

  const fileContent = JSON.stringify(payload, null, 2);
  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' })
  );
  form.append('file', new Blob([fileContent], { type: 'application/json' }));

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      body: form,
    }
  );

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as any).error?.message || `Google Drive upload failed: HTTP ${res.status}`);
  }

  return await res.json();
}

export async function uploadFullArchiveToDrive(
  accessToken: string,
  archiveBlob: Blob,
  label: string
): Promise<{ id: string; name: string }> {
  const dateStr = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `ETHLab_FullBackup_${dateStr}.tar.gz`;
  const metadata = {
    name: fileName,
    description: `ETHLab Full Site Backup (Files + Data): ${label}`,
    mimeType: 'application/gzip',
  };

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' })
  );
  form.append('file', new Blob([archiveBlob], { type: 'application/gzip' }));

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      body: form,
    }
  );

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as any).error?.message || `Google Drive full upload failed: HTTP ${res.status}`);
  }

  return await res.json();
}

export async function downloadBackupFromDrive(accessToken: string, fileId: string): Promise<any> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!res.ok) {
    throw new Error(`Failed to download backup from Google Drive: HTTP ${res.status}`);
  }
  return await res.json();
}

export async function downloadDriveBackupBlob(accessToken: string, fileId: string): Promise<Blob> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!res.ok) {
    throw new Error(`Failed to download full backup from Google Drive: HTTP ${res.status}`);
  }
  return await res.blob();
}

export async function deleteDriveBackup(accessToken: string, fileId: string): Promise<void> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!res.ok) {
    throw new Error(`Failed to delete backup from Google Drive: HTTP ${res.status}`);
  }
}
