import type { JSX } from "preact";

type IconProps = { size?: number; class?: string };

export function PrismIcon({ size = 18, class: className }: IconProps): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      class={className}
      aria-hidden="true"
    >
      <path
        fill-rule="evenodd"
        clip-rule="evenodd"
        d="M9.12 2.45C9.5 1.76 10.5 1.76 10.88 2.45L17.85 15.1C18.21 15.77 17.73 16.58 16.97 16.58H3.03C2.27 16.58 1.79 15.77 2.15 15.1L9.12 2.45ZM10 4.35L4.33 14.64L9.38 11.42V4.35H10ZM10.62 4.35V11.42L15.67 14.64L10 4.35H10.62ZM10 12.48L5.22 15.33H14.78L10 12.48Z"
        fill="currentColor"
      />
      <path
        d="M16.2 2.1L16.65 3.35L17.9 3.8L16.65 4.25L16.2 5.5L15.75 4.25L14.5 3.8L15.75 3.35L16.2 2.1Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function PlusIcon({ size = 15, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M8 3.25V12.75M3.25 8H12.75"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
      />
    </svg>
  );
}

export function HistoryIcon({ size = 15, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M2.5 8A5.5 5.5 0 1 1 4.1 11.9M2.5 4.5V8H6"
        stroke="currentColor"
        stroke-width="1.45"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M8 5.2V8.2L10 9.5"
        stroke="currentColor"
        stroke-width="1.45"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function SettingsIcon({ size = 15, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" class={className}>
      <path
        d="M12 15.25A3.25 3.25 0 1 0 12 8.75A3.25 3.25 0 0 0 12 15.25Z"
        stroke="currentColor"
        stroke-width="1.85"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1.08 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function CloseIcon({ size = 15, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M4.2 4.2L11.8 11.8M11.8 4.2L4.2 11.8"
        stroke="currentColor"
        stroke-width="1.55"
        stroke-linecap="round"
      />
    </svg>
  );
}

export function SendIcon({ size = 15, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M8 12.5V3.5M8 3.5L4.2 7.3M8 3.5L11.8 7.3"
        stroke="currentColor"
        stroke-width="1.7"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function StopIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <rect x="4" y="4" width="8" height="8" rx="1.6" fill="currentColor" />
    </svg>
  );
}

export function CopyIcon({ size = 13, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.6" stroke="currentColor" stroke-width="1.35" />
      <path
        d="M10.5 5.5V3.9C10.5 3.13 9.87 2.5 9.1 2.5H3.9C3.13 2.5 2.5 3.13 2.5 3.9V9.1C2.5 9.87 3.13 10.5 3.9 10.5H5.5"
        stroke="currentColor"
        stroke-width="1.35"
      />
    </svg>
  );
}

export function CheckIcon({ size = 13, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M3.5 8.3L6.6 11.4L12.7 4.8"
        stroke="currentColor"
        stroke-width="1.65"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function RefreshIcon({ size = 13, class: className }: IconProps): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      class={className}
      aria-hidden="true"
    >
      <path
        d="M13.25 8A5.25 5.25 0 1 1 8 2.75C9.47 2.75 10.88 3.33 11.93 4.35L13.25 5.67"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M13.25 2.75V5.67H10.33"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function FileTextIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M4.2 2.2H9.3L12.3 5.2V12.8C12.3 13.35 11.85 13.8 11.3 13.8H4.2C3.65 13.8 3.2 13.35 3.2 12.8V3.2C3.2 2.65 3.65 2.2 4.2 2.2Z"
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linejoin="round"
      />
      <path
        d="M5.4 8.2H10.1M5.4 10.6H8.8"
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linecap="round"
      />
    </svg>
  );
}

export function BookIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M3.2 12.6C3.2 11.8 3.85 11.2 4.65 11.2H12.8V2.2H4.65C3.85 2.2 3.2 2.85 3.2 3.65V12.6ZM3.2 12.6C3.2 13.35 3.85 13.8 4.65 13.8H12.8"
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M5.8 5.4H10.4M5.8 7.8H9.2"
        stroke="currentColor"
        stroke-width="1.25"
        stroke-linecap="round"
      />
    </svg>
  );
}

export function QuoteIcon({ size = 13, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M3.2 6.8H6.5V10.8C6.5 11.6 5.9 12.3 5.1 12.5L4.4 11.6C5 11.4 5.3 10.9 5.3 10.2H3.2V6.8ZM9.5 6.8H12.8V10.8C12.8 11.6 12.2 12.3 11.4 12.5L10.7 11.6C11.3 11.4 11.6 10.9 11.6 10.2H9.5V6.8Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function TrashIcon({ size = 13, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M3 4.5H13M6 4.5V3.2C6 2.8 6.3 2.5 6.7 2.5H9.3C9.7 2.5 10 2.8 10 3.2V4.5M4.5 4.5L5.1 12.6C5.15 13.1 5.55 13.5 6.05 13.5H9.95C10.45 13.5 10.85 13.1 10.9 12.6L11.5 4.5"
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function SparklesIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M8 2L9.4 5.8L13.2 7.2L9.4 8.6L8 12.4L6.6 8.6L2.8 7.2L6.6 5.8L8 2Z"
        fill="currentColor"
      />
      <path
        d="M12.6 10.4L13.2 12L14.8 12.6L13.2 13.2L12.6 14.8L12 13.2L10.4 12.6L12 12L12.6 10.4Z"
        fill="currentColor"
        fill-opacity="0.7"
      />
    </svg>
  );
}

export function KeyIcon({ size = 15, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <circle cx="5.5" cy="7.5" r="3" stroke="currentColor" stroke-width="1.35" />
      <path
        d="M8.1 9.1L13.4 13.5M11.2 11.7L12.7 10.2M12.6 12.9L14 11.5"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function RouteIcon({ size = 15, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <circle cx="4" cy="4" r="1.75" stroke="currentColor" stroke-width="1.35" />
      <circle cx="12" cy="4" r="1.75" stroke="currentColor" stroke-width="1.35" />
      <circle cx="12" cy="12" r="1.75" stroke="currentColor" stroke-width="1.35" />
      <path
        d="M5.75 4H10.25M4 5.75V9.5C4 10.88 5.12 12 6.5 12H10.25"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
      />
    </svg>
  );
}

export function SlidersIcon({ size = 15, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M2.5 4.2H6.5M9.5 4.2H13.5M2.5 8H9.5M12.5 8H13.5M2.5 11.8H4.5M7.5 11.8H13.5"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
      />
      <circle cx="8" cy="4.2" r="1.5" stroke="currentColor" stroke-width="1.35" />
      <circle cx="11" cy="8" r="1.5" stroke="currentColor" stroke-width="1.35" />
      <circle cx="6" cy="11.8" r="1.5" stroke="currentColor" stroke-width="1.35" />
    </svg>
  );
}

export function ShieldCheckIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M8 1.9L13 3.9V7.8C13 10.95 10.85 13.3 8 14.2C5.15 13.3 3 10.95 3 7.8V3.9L8 1.9Z"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linejoin="round"
      />
      <path
        d="M5.8 8.1L7.3 9.6L10.4 6.4"
        stroke="currentColor"
        stroke-width="1.4"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function EyeIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M1.8 8C3.1 5.4 5.3 4 8 4C10.7 4 12.9 5.4 14.2 8C12.9 10.6 10.7 12 8 12C5.3 12 3.1 10.6 1.8 8Z"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linejoin="round"
      />
      <circle cx="8" cy="8" r="1.8" stroke="currentColor" stroke-width="1.35" />
    </svg>
  );
}

export function EyeOffIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M2.5 2.5L13.5 13.5M6.7 6.8A1.8 1.8 0 0 0 9.2 9.3M4.4 4.8C3.3 5.5 2.4 6.6 1.8 8C3.1 10.6 5.3 12 8 12C9.2 12 10.3 11.7 11.3 11.1M7 4.1C7.3 4.03 7.65 4 8 4C10.7 4 12.9 5.4 14.2 8C13.8 8.8 13.3 9.5 12.7 10.1"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function ArrowLeftIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M12.5 8H3.5M3.5 8L7.3 4.2M3.5 8L7.3 11.8"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function ZapIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M8.9 2L3.5 9H7.7L7.1 14L12.5 7H8.3L8.9 2Z"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function EditIcon({ size = 13, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M11.4 2.6L13.4 4.6L5.6 12.4L3 13L3.6 10.4L11.4 2.6Z"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function ChevronLeftIcon({ size = 12, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M10 3.5L5.5 8L10 12.5"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function ChevronRightIcon({ size = 12, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M6 3.5L10.5 8L6 12.5"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function ChevronUpIcon({ size = 12, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M3.5 10L8 5.5L12.5 10"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function ChevronDownIcon({ size = 12, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M3.5 6L8 10.5L12.5 6"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function ArrowDownIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M8 3.2V12.4M8 12.4L4.2 8.6M8 12.4L11.8 8.6"
        stroke="currentColor"
        stroke-width="1.65"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function DownloadIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M8 2.8V10.2M8 10.2L5 7.2M8 10.2L11 7.2M3 12.8H13"
        stroke="currentColor"
        stroke-width="1.45"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function UploadIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M8 10.2V2.8M8 2.8L5 5.8M8 2.8L11 5.8M3 12.8H13"
        stroke="currentColor"
        stroke-width="1.45"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function CloudCheckIcon({ size = 13, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M4.5 12.2H11.8C13.1 12.2 14.1 11.2 14.1 9.9C14.1 8.7 13.2 7.8 12.1 7.6C11.7 5.5 9.9 4 7.7 4C5.4 4 3.6 5.7 3.4 7.9C2.5 8.2 1.9 9 1.9 10C1.9 11.2 2.9 12.2 4.5 12.2Z"
        stroke="currentColor"
        stroke-width="1.25"
        stroke-linejoin="round"
      />
      <path
        d="M6.2 8.7L7.5 10L10.2 7.2"
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function ImageIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <rect x="2" y="2.6" width="12" height="10.8" rx="2" stroke="currentColor" stroke-width="1.35" />
      <circle cx="5.6" cy="6.1" r="1.1" fill="currentColor" />
      <path
        d="M2.6 11.5L6.1 8.1L8.8 10.6L10.8 8.7L13.4 11.4"
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function CodeIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M5.6 4.4L2.2 8L5.6 11.6M10.4 4.4L13.8 8L10.4 11.6M9 3.2L7 12.8"
        stroke="currentColor"
        stroke-width="1.4"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function CropIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M4.5 2V11.5H14M2 4.5H11.5V14"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function FolderIcon({ size = 13, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M2.2 4.2C2.2 3.54 2.74 3 3.4 3H6.2L7.6 4.5H12.6C13.26 4.5 13.8 5.04 13.8 5.7V11.8C13.8 12.46 13.26 13 12.6 13H3.4C2.74 13 2.2 12.46 2.2 11.8V4.2Z"
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function TagIcon({ size = 13, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M2.5 8.4V3.5C2.5 2.95 2.95 2.5 3.5 2.5H8.4L13.5 7.6L8.4 12.7L2.5 8.4Z"
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linejoin="round"
      />
      <circle cx="5.6" cy="5.6" r="1" fill="currentColor" />
    </svg>
  );
}

export function NoteIcon({ size = 13, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M3.2 2.5H12.8C13.19 2.5 13.5 2.81 13.5 3.2V10.1L10.1 13.5H3.2C2.81 13.5 2.5 13.19 2.5 12.8V3.2C2.5 2.81 2.81 2.5 3.2 2.5Z"
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linejoin="round"
      />
      <path
        d="M10 13.4V10H13.4M5 6H10.5M5 8.5H8.5"
        stroke="currentColor"
        stroke-width="1.2"
        stroke-linecap="round"
      />
    </svg>
  );
}

export function GlobeIcon({ size = 13, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <circle cx="8" cy="8" r="5.5" stroke="currentColor" stroke-width="1.3" />
      <ellipse cx="8" cy="8" rx="2.6" ry="5.5" stroke="currentColor" stroke-width="1.2" />
      <path d="M2.7 8H13.3" stroke="currentColor" stroke-width="1.2" />
    </svg>
  );
}

export function HighlighterIcon({ size = 15, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M9.6 2.5L13.5 6.4L7.2 12.7H3.3V8.8L9.6 2.5Z"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linejoin="round"
      />
      <path
        d="M7.6 4.5L11.5 8.4M2.5 13.8H13.5"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
      />
    </svg>
  );
}

export function SearchIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <circle cx="7.1" cy="7.1" r="4.5" stroke="currentColor" stroke-width="1.4" />
      <path
        d="M10.5 10.5L13.6 13.6"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
      />
    </svg>
  );
}

export function UndoIcon({ size = 13, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M4.2 5.8H9.8C11.7 5.8 13.2 7.3 13.2 9.2C13.2 11.1 11.7 12.6 9.8 12.6H6.2"
        stroke="currentColor"
        stroke-width="1.4"
        stroke-linecap="round"
      />
      <path
        d="M6.4 3.4L3.6 5.8L6.4 8.2"
        stroke="currentColor"
        stroke-width="1.4"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function FilterIcon({ size = 13, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M2.4 3.4H13.6L9.4 8.4V12.6L6.6 11.2V8.4L2.4 3.4Z"
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function DatabaseIcon({ size = 15, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <ellipse cx="8" cy="4.2" rx="5.2" ry="2.1" stroke="currentColor" stroke-width="1.35" />
      <path
        d="M2.8 4.2V8C2.8 9.16 5.13 10.1 8 10.1C10.87 10.1 13.2 9.16 13.2 8V4.2"
        stroke="currentColor"
        stroke-width="1.35"
      />
      <path
        d="M2.8 8V11.8C2.8 12.96 5.13 13.9 8 13.9C10.87 13.9 13.2 12.96 13.2 11.8V8"
        stroke="currentColor"
        stroke-width="1.35"
      />
    </svg>
  );
}

export function TableIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <rect x="2.2" y="2.6" width="11.6" height="10.8" rx="1.6" stroke="currentColor" stroke-width="1.35" />
      <path
        d="M2.2 6.2H13.8M2.2 9.8H13.8M6.6 6.2V13.4"
        stroke="currentColor"
        stroke-width="1.25"
      />
    </svg>
  );
}

export function MoreHorizontalIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <circle cx="3.5" cy="8" r="1.25" fill="currentColor" />
      <circle cx="8" cy="8" r="1.25" fill="currentColor" />
      <circle cx="12.5" cy="8" r="1.25" fill="currentColor" />
    </svg>
  );
}

export function MessageSquareIcon({ size = 15, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M13.5 9.8a1.4 1.4 0 0 1-1.4 1.4H5.2L2.5 13.5V3.9a1.4 1.4 0 0 1 1.4-1.4h8.2a1.4 1.4 0 0 1 1.4 1.4v5.9Z"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linejoin="round"
      />
      <path
        d="M5.4 6.2h5.2M5.4 8.5h3.4"
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linecap="round"
      />
    </svg>
  );
}

export function MailIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <rect
        x="2"
        y="3.2"
        width="12"
        height="9.6"
        rx="1.6"
        stroke="currentColor"
        stroke-width="1.35"
      />
      <path
        d="M2.6 4.4 8 8.6l5.4-4.2"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function PinIcon({
  size = 13,
  class: className,
  filled = false,
}: IconProps & { filled?: boolean }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M9.7 2.2 13.8 6.3 12.7 7.4 11.7 6.9 9.1 9.5 9.5 11.3 8.5 12.3 5.8 9.6 2.8 12.6 2.2 13.2 2.8 12.6 5.8 9.6 3.7 7.5 4.7 6.5 6.5 6.9 9.1 4.3 8.6 3.3 9.7 2.2Z"
        fill={filled ? "currentColor" : "none"}
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function ExternalWindowIcon({ size = 13, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M9.2 2.6H13.4V6.8M13.2 2.8L7.4 8.6"
        stroke="currentColor"
        stroke-width="1.4"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M7.2 3.2H4.1C3.27 3.2 2.6 3.87 2.6 4.7V11.9C2.6 12.73 3.27 13.4 4.1 13.4H11.3C12.13 13.4 12.8 12.73 12.8 11.9V8.8"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function HelpCircleIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <circle cx="8" cy="8" r="6.2" stroke="currentColor" stroke-width="1.35" />
      <path
        d="M6.2 6.35A1.85 1.85 0 0 1 9.85 6.8c0 1.05-1.2 1.35-1.65 1.85-.16.18-.2.42-.2.75"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <circle cx="8" cy="11.65" r="0.85" fill="currentColor" />
    </svg>
  );
}

export function QueueIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M2.5 4.2H11.5M2.5 8H9.2M2.5 11.8H7.2"
        stroke="currentColor"
        stroke-width="1.45"
        stroke-linecap="round"
      />
      <path
        d="M11.6 8.2V13.4M9.4 10.4L11.6 8.2L13.8 10.4"
        stroke="currentColor"
        stroke-width="1.45"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function NetworkIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <circle cx="8" cy="8" r="2.1" stroke="currentColor" stroke-width="1.35" />
      <circle cx="3.3" cy="3.7" r="1.45" stroke="currentColor" stroke-width="1.3" />
      <circle cx="12.7" cy="3.9" r="1.45" stroke="currentColor" stroke-width="1.3" />
      <circle cx="3.5" cy="12.4" r="1.45" stroke="currentColor" stroke-width="1.3" />
      <circle cx="12.6" cy="12.2" r="1.45" stroke="currentColor" stroke-width="1.3" />
      <path
        d="M4.45 4.8L6.5 6.6M11.55 4.95L9.5 6.65M4.65 11.3L6.55 9.45M11.45 11.15L9.5 9.45"
        stroke="currentColor"
        stroke-width="1.25"
        stroke-linecap="round"
      />
    </svg>
  );
}

export function FitViewIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M2.5 5.5V3.5C2.5 2.95 2.95 2.5 3.5 2.5H5.5M10.5 2.5H12.5C13.05 2.5 13.5 2.95 13.5 3.5V5.5M13.5 10.5V12.5C13.5 13.05 13.05 13.5 12.5 13.5H10.5M5.5 13.5H3.5C2.95 13.5 2.5 13.05 2.5 12.5V10.5"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <circle cx="8" cy="8" r="1.6" fill="currentColor" />
    </svg>
  );
}

export function LassoIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <rect
        x="2.6"
        y="2.6"
        width="10.8"
        height="10.8"
        rx="2.2"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-dasharray="2.5 2"
      />
      <circle cx="6.2" cy="6.4" r="1.3" fill="currentColor" />
      <circle cx="10.1" cy="9.7" r="1.3" fill="currentColor" />
    </svg>
  );
}

export function RadarIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.3" />
      <circle cx="8" cy="8" r="3.4" stroke="currentColor" stroke-width="1.15" stroke-opacity="0.7" />
      <path
        d="M8 8L12.1 4.1"
        stroke="currentColor"
        stroke-width="1.45"
        stroke-linecap="round"
      />
      <circle cx="8" cy="8" r="1.25" fill="currentColor" />
    </svg>
  );
}

export function StarIcon({
  size = 13,
  filled = false,
  class: className,
}: IconProps & { filled?: boolean }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M8 1.9l1.86 3.77 4.16.6-3.01 2.94.71 4.14L8 11.4l-3.72 1.95.71-4.14L1.98 6.27l4.16-.6L8 1.9z"
        fill={filled ? "currentColor" : "none"}
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function CommandIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M11.5 6H4.5A2 2 0 116.5 4v8a2 2 0 11-2-2h7a2 2 0 11-2 2V4a2 2 0 112 2z"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function ListOutlineIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M5.5 4h8M5.5 8h8M5.5 12h6"
        stroke="currentColor"
        stroke-width="1.4"
        stroke-linecap="round"
      />
      <circle cx="2.75" cy="4" r="1" fill="currentColor" />
      <circle cx="2.75" cy="8" r="1" fill="currentColor" />
      <circle cx="2.75" cy="12" r="1" fill="currentColor" />
    </svg>
  );
}

export function ClipboardCheckIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <rect
        x="3"
        y="3"
        width="10"
        height="11"
        rx="1.8"
        stroke="currentColor"
        stroke-width="1.35"
      />
      <path
        d="M6 3V2.2A.7.7 0 016.7 1.5h2.6a.7.7 0 01.7.7V3"
        stroke="currentColor"
        stroke-width="1.35"
      />
      <path
        d="M5.6 8.8l1.6 1.6 3.2-3.4"
        stroke="currentColor"
        stroke-width="1.45"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function XRayLensIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M2.2 5.2V3.4A1.2 1.2 0 013.4 2.2h1.8M10.8 2.2h1.8a1.2 1.2 0 011.2 1.2v1.8M13.8 10.8v1.8a1.2 1.2 0 01-1.2 1.2h-1.8M5.2 13.8H3.4a1.2 1.2 0 01-1.2-1.2v-1.8"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
      />
      <circle cx="8" cy="8" r="2.6" stroke="currentColor" stroke-width="1.35" />
      <path
        d="M8 4.2v1M8 10.8v1M4.2 8h1M10.8 8h1"
        stroke="currentColor"
        stroke-width="1.2"
        stroke-linecap="round"
      />
    </svg>
  );
}

export function PresentationIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <rect
        x="1.75"
        y="2.5"
        width="12.5"
        height="8.25"
        rx="1.5"
        stroke="currentColor"
        stroke-width="1.35"
      />
      <path
        d="M8 10.75v2.75M5.25 13.5h5.5M4.5 5.5h3.5M4.5 8h2.5"
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linecap="round"
      />
      <rect
        x="9.5"
        y="5.1"
        width="2.6"
        height="3.1"
        rx="0.5"
        stroke="currentColor"
        stroke-width="1.2"
      />
    </svg>
  );
}

export function BenchmarkIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M2.25 2.5v10.25c0 .41.34.75.75.75h10.75"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M4.2 10.6L6.9 7.9L9.8 6.4L13.1 3.7"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-dasharray="2 1.6"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <circle cx="4.2" cy="10.6" r="1.2" fill="currentColor" />
      <circle cx="6.9" cy="7.9" r="1.2" fill="currentColor" />
      <circle cx="9.8" cy="6.4" r="1.2" fill="currentColor" />
      <circle cx="13.1" cy="3.7" r="1.35" fill="currentColor" />
      <circle cx="9.2" cy="10.2" r="0.95" fill="currentColor" fill-opacity="0.45" />
      <circle cx="12.1" cy="8.6" r="0.95" fill="currentColor" fill-opacity="0.45" />
    </svg>
  );
}

export function CalculatorAuditIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <rect
        x="2.25"
        y="1.75"
        width="11.5"
        height="12.5"
        rx="2"
        stroke="currentColor"
        stroke-width="1.3"
      />
      <rect
        x="4.25"
        y="3.75"
        width="7.5"
        height="2.5"
        rx="0.6"
        stroke="currentColor"
        stroke-width="1.1"
      />
      <circle cx="5.1" cy="8.6" r="0.75" fill="currentColor" />
      <circle cx="8" cy="8.6" r="0.75" fill="currentColor" />
      <circle cx="5.1" cy="11.3" r="0.75" fill="currentColor" />
      <path
        d="M8.6 11.1L9.9 12.3L12.1 9.6"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function FlaskNotebookIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M6.1 2.2h3.8M6.8 2.2v3.3L3.1 12.1c-.4.7.1 1.6.9 1.6h8c.8 0 1.3-.9.9-1.6L9.2 5.5V2.2"
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M4.6 10.2h6.8"
        stroke="currentColor"
        stroke-width="1.15"
        stroke-linecap="round"
        stroke-dasharray="1.8 1.4"
      />
      <circle cx="6.7" cy="11.9" r="0.7" fill="currentColor" />
      <circle cx="9.6" cy="11.6" r="0.6" fill="currentColor" />
    </svg>
  );
}

export function FieldPulseIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <circle cx="8" cy="8" r="6.2" stroke="currentColor" stroke-width="1.25" stroke-opacity="0.45" />
      <path
        d="M8 1.8a6.2 6.2 0 0 1 6.2 6.2"
        stroke="currentColor"
        stroke-width="1.4"
        stroke-linecap="round"
      />
      <circle cx="8" cy="8" r="3.4" stroke="currentColor" stroke-width="1.2" stroke-opacity="0.7" />
      <path
        d="M8 8L12.1 4.1"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
      />
      <circle cx="8" cy="8" r="1.2" fill="currentColor" />
    </svg>
  );
}

export function ThumbUpIcon({
  size = 14,
  class: className,
  filled = false,
}: IconProps & { filled?: boolean }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M5.5 7.2V13.5H3.2a1 1 0 0 1-1-1V8.2a1 1 0 0 1 1-1h2.3zm0 0 2.3-4.6a1.1 1.1 0 0 1 2 .55v2.85h2.6a1.3 1.3 0 0 1 1.27 1.56l-.8 3.9A1.5 1.5 0 0 1 11.4 13.5H5.5"
        stroke="currentColor"
        stroke-width="1.25"
        stroke-linecap="round"
        stroke-linejoin="round"
        fill={filled ? "currentColor" : "none"}
        fill-opacity={filled ? "0.22" : "0"}
      />
    </svg>
  );
}

export function BookmarkIcon({
  size = 14,
  class: className,
  filled = false,
}: IconProps & { filled?: boolean }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M4 2.4h8a1 1 0 0 1 1 1v10.4L8 10.6 3 13.8V3.4a1 1 0 0 1 1-1Z"
        stroke="currentColor"
        stroke-width="1.25"
        stroke-linecap="round"
        stroke-linejoin="round"
        fill={filled ? "currentColor" : "none"}
        fill-opacity={filled ? "0.24" : "0"}
      />
    </svg>
  );
}

export function StudiosGridIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <rect x="2.2" y="2.2" width="4.8" height="4.8" rx="1.2" stroke="currentColor" stroke-width="1.3" />
      <rect x="9" y="2.2" width="4.8" height="4.8" rx="1.2" stroke="currentColor" stroke-width="1.3" />
      <rect x="2.2" y="9" width="4.8" height="4.8" rx="1.2" stroke="currentColor" stroke-width="1.3" />
      <rect x="9" y="9" width="4.8" height="4.8" rx="1.2" stroke="currentColor" stroke-width="1.3" />
    </svg>
  );
}

export function CanvasIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <rect x="1.8" y="2.2" width="5.2" height="4.2" rx="1.1" stroke="currentColor" stroke-width="1.3" />
      <rect x="9.0" y="9.6" width="5.2" height="4.2" rx="1.1" stroke="currentColor" stroke-width="1.3" />
      <rect x="9.6" y="2.4" width="4.4" height="3.6" rx="1.0" stroke="currentColor" stroke-width="1.2" stroke-opacity="0.7" />
      <path
        d="M7 4.3C8.2 4.3 8.2 11.7 9 11.7"
        stroke="currentColor"
        stroke-width="1.25"
        stroke-linecap="round"
      />
      <circle cx="4.4" cy="11.7" r="1.4" stroke="currentColor" stroke-width="1.2" stroke-opacity="0.7" />
    </svg>
  );
}

export function RedoIcon({ size = 13, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M10.5 3.6L13.5 6.4L10.5 9.2"
        stroke="currentColor"
        stroke-width="1.4"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M13 6.4H6.4C4.2 6.4 2.6 8 2.6 10C2.6 12 4.2 13.4 6.4 13.4H9.4"
        stroke="currentColor"
        stroke-width="1.4"
        stroke-linecap="round"
      />
    </svg>
  );
}

export function GitBranchIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <circle cx="4.5" cy="3.5" r="1.75" stroke="currentColor" stroke-width="1.35" />
      <circle cx="4.5" cy="12.5" r="1.75" stroke="currentColor" stroke-width="1.35" />
      <circle cx="11.5" cy="5.5" r="1.75" stroke="currentColor" stroke-width="1.35" />
      <path
        d="M4.5 5.25V10.75M11.5 7.25C11.5 9.6 9.5 10.6 6.25 11.8"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
      />
    </svg>
  );
}

export function DeepResearchIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <circle cx="7.2" cy="7.2" r="4.8" stroke="currentColor" stroke-width="1.35" />
      <path
        d="M10.9 10.9L14 14"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
      />
      <path
        d="M7.2 4.6V9.8M4.6 7.2H9.8"
        stroke="currentColor"
        stroke-width="1.2"
        stroke-linecap="round"
      />
      <circle cx="12.6" cy="3.2" r="1.2" fill="currentColor" />
    </svg>
  );
}

export function LanguagesIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M2.2 4.2H8.6M5.4 2.5V4.2M7.2 4.2C6.8 6.4 5.4 8.2 3.1 9.4M4.1 6.1C4.9 7.2 6.1 8.3 7.5 9.1"
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M8.8 13.5L11.2 7.2L13.6 13.5M9.6 11.5H12.8"
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function GitCompareIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <circle cx="4" cy="3.5" r="1.6" stroke="currentColor" stroke-width="1.3" />
      <circle cx="12" cy="12.5" r="1.6" stroke="currentColor" stroke-width="1.3" />
      <path
        d="M4 5.1V11.2C4 12 4.6 12.5 5.4 12.5H7.2M12 10.9V4.8C12 4 11.4 3.5 10.6 3.5H8.8"
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linecap="round"
      />
      <path
        d="M9.9 2.2L8.4 3.5L9.9 4.8M6.1 11.2L7.6 12.5L6.1 13.8"
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function SwapHorizontalIcon({ size = 13, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M3 5.5H13M10.5 3L13 5.5L10.5 8M13 10.5H3M5.5 8L3 10.5L5.5 13"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function CompassGapIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.3" />
      <polygon
        points="10.8,5.2 9.1,9.1 5.2,10.8 6.9,6.9"
        stroke="currentColor"
        stroke-width="1.2"
        stroke-linejoin="round"
      />
      <circle cx="8" cy="8" r="0.9" fill="currentColor" />
    </svg>
  );
}

export function ArrowUpCircleIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <circle cx="8" cy="8" r="6.2" stroke="currentColor" stroke-width="1.3" />
      <path
        d="M8 11.2V5M5.3 7.5L8 4.8L10.7 7.5"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function ListOrderedIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M6.5 4H13.5M6.5 8H13.5M6.5 12H13.5"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
      />
      <path
        d="M2.6 3.5H3.6V5.5M2.6 5.5H4.4M2.5 7.4C2.9 7 3.9 7 3.9 7.8C3.9 8.3 2.5 8.8 2.5 9.2H4.2M2.5 11.3H3.9L3.1 12.1C3.8 12.1 4.1 12.5 4.1 13C4.1 13.5 3.2 13.7 2.5 13.3"
        stroke="currentColor"
        stroke-width="1.15"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function AlertTriangleIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <path
        d="M7.14 2.75L1.86 12C1.48 12.66 1.96 13.5 2.72 13.5H13.28C14.04 13.5 14.52 12.66 14.14 12L8.86 2.75C8.48 2.08 7.52 2.08 7.14 2.75Z"
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linejoin="round"
      />
      <path d="M8 6.2V9.3" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" />
      <circle cx="8" cy="11.3" r="0.75" fill="currentColor" />
    </svg>
  );
}

export function ClipboardIcon({ size = 14, class: className }: IconProps): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" class={className}>
      <rect
        x="5.25"
        y="1.75"
        width="5.5"
        height="2.5"
        rx="0.9"
        stroke="currentColor"
        stroke-width="1.25"
      />
      <path
        d="M5.25 3H3.8C3.08 3 2.5 3.58 2.5 4.3V12.7C2.5 13.42 3.08 14 3.8 14H12.2C12.92 14 13.5 13.42 13.5 12.7V4.3C13.5 3.58 12.92 3 12.2 3H10.75"
        stroke="currentColor"
        stroke-width="1.25"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M5.25 7.5H10.75M5.25 10.25H8.8"
        stroke="currentColor"
        stroke-width="1.25"
        stroke-linecap="round"
      />
    </svg>
  );
}
