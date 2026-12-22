import React from 'react';
import { ShieldCheck, ShieldOff } from 'lucide-react';
import { PillSwitch } from './ui/PillSwitch';

interface GgufScanToggleProps {
  enabled: boolean;
  onChange: (next: boolean) => void | Promise<void>;
  label?: string;
  title?: string;
  disabled?: boolean;
  compact?: boolean;
}

export function GgufScanToggle({
  enabled,
  onChange,
  label = 'GGUF Scan',
  title = 'Scan .gguf head, metadata, padding, and tail bytes before loading or after pulling',
  disabled = false,
  compact = false,
}: GgufScanToggleProps) {
  return (
    <PillSwitch
      variant="pill"
      checked={enabled}
      onChange={onChange}
      label={label}
      title={title}
      disabled={disabled}
      compact={compact}
      icon={
        enabled ? (
          <ShieldCheck className="h-3.5 w-3.5 text-accent shrink-0" />
        ) : (
          <ShieldOff className="h-3.5 w-3.5 text-ink-muted shrink-0" />
        )
      }
    />
  );
}
