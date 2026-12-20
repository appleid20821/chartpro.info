interface VipBadgeProps {
  compact?: boolean;
  className?: string;
}

/**
 * Tiny glossy metallic gold "VIP" text shown beside disabled buttons for guests.
 */
export function VipBadge({ compact = false, className = '' }: VipBadgeProps) {
  return (
    <span
      dir="ltr"
      aria-label="VIP"
      className={`vip-gold-text inline-block font-extrabold tracking-wider uppercase leading-none select-none shrink-0 ${
        compact ? 'text-[7px]' : 'text-[9px]'
      } ${className}`}
    >
      VIP
    </span>
  );
}
