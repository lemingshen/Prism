import type { JSX } from "preact";
import type { UiLocalePreference } from "../../core/i18n";
import { GlobeIcon } from "./Icons";

/**
 * Crisp, 100%-offline inline SVG country/region flags so flags render identically across
 * macOS, Windows (where Segoe UI Emoji omits flag emojis), and Linux inside Zotero.
 */
export function LocaleFlagIcon({
  locale,
  width = 18,
  height = 12,
}: {
  locale: UiLocalePreference;
  width?: number;
  height?: number;
}): JSX.Element {
  if (locale === "auto") {
    return (
      <span
        class="prism-flag-wrap is-globe"
        style={{ width: `${width}px`, height: `${height}px` }}
        aria-hidden="true"
      >
        <GlobeIcon size={12} />
      </span>
    );
  }

  switch (locale) {
    case "en-US":
      return (
        <svg
          class="prism-flag-svg"
          width={width}
          height={height}
          viewBox="0 0 18 12"
          aria-hidden="true"
        >
          <rect width="18" height="12" rx="1.8" fill="#ffffff" />
          <rect y="0" width="18" height="1.09" fill="#b22234" />
          <rect y="2.18" width="18" height="1.09" fill="#b22234" />
          <rect y="4.36" width="18" height="1.09" fill="#b22234" />
          <rect y="6.55" width="18" height="1.09" fill="#b22234" />
          <rect y="8.73" width="18" height="1.09" fill="#b22234" />
          <rect y="10.91" width="18" height="1.09" fill="#b22234" />
          <rect width="8.2" height="6.55" fill="#3c3b6e" />
          <g fill="#ffffff">
            <circle cx="1.6" cy="1.35" r="0.48" />
            <circle cx="3.3" cy="1.35" r="0.48" />
            <circle cx="5.0" cy="1.35" r="0.48" />
            <circle cx="6.7" cy="1.35" r="0.48" />
            <circle cx="2.45" cy="2.65" r="0.48" />
            <circle cx="4.15" cy="2.65" r="0.48" />
            <circle cx="5.85" cy="2.65" r="0.48" />
            <circle cx="1.6" cy="3.95" r="0.48" />
            <circle cx="3.3" cy="3.95" r="0.48" />
            <circle cx="5.0" cy="3.95" r="0.48" />
            <circle cx="6.7" cy="3.95" r="0.48" />
            <circle cx="2.45" cy="5.25" r="0.48" />
            <circle cx="4.15" cy="5.25" r="0.48" />
            <circle cx="5.85" cy="5.25" r="0.48" />
          </g>
        </svg>
      );

    case "en-GB":
      return (
        <svg
          class="prism-flag-svg"
          width={width}
          height={height}
          viewBox="0 0 18 12"
          aria-hidden="true"
        >
          <clipPath id="prism-flag-gb-clip">
            <rect width="18" height="12" rx="1.8" />
          </clipPath>
          <g clip-path="url(#prism-flag-gb-clip)">
            <rect width="18" height="12" fill="#012169" />
            <path d="M0,0 L18,12 M18,0 L0,12" stroke="#ffffff" stroke-width="2.4" />
            <path d="M0,0 L18,12 M18,0 L0,12" stroke="#c8102e" stroke-width="1.15" />
            <path d="M9,0 V12 M0,6 H18" stroke="#ffffff" stroke-width="3.6" />
            <path d="M9,0 V12 M0,6 H18" stroke="#c8102e" stroke-width="2.1" />
          </g>
        </svg>
      );

    case "zh-CN":
      return (
        <svg
          class="prism-flag-svg"
          width={width}
          height={height}
          viewBox="0 0 18 12"
          aria-hidden="true"
        >
          <rect width="18" height="12" rx="1.8" fill="#de2910" />
          <polygon
            fill="#ffde00"
            points="3.4,1.65 3.85,3.05 5.3,3.05 4.12,3.9 4.57,5.3 3.4,4.45 2.23,5.3 2.68,3.9 1.5,3.05 2.95,3.05"
          />
          <g fill="#ffde00">
            <circle cx="6.5" cy="1.8" r="0.52" />
            <circle cx="7.45" cy="3.05" r="0.52" />
            <circle cx="7.45" cy="4.65" r="0.52" />
            <circle cx="6.5" cy="5.85" r="0.52" />
          </g>
        </svg>
      );

    case "zh-HK":
      return (
        <svg
          class="prism-flag-svg"
          width={width}
          height={height}
          viewBox="0 0 18 12"
          aria-hidden="true"
        >
          <rect width="18" height="12" rx="1.8" fill="#de2910" />
          {/* Stylised 5-petal white Bauhinia blakeana blossom */}
          <g transform="translate(9,6)" fill="#ffffff">
            <ellipse cx="0" cy="-2.25" rx="1.05" ry="1.9" transform="rotate(0)" />
            <ellipse cx="0" cy="-2.25" rx="1.05" ry="1.9" transform="rotate(72)" />
            <ellipse cx="0" cy="-2.25" rx="1.05" ry="1.9" transform="rotate(144)" />
            <ellipse cx="0" cy="-2.25" rx="1.05" ry="1.9" transform="rotate(216)" />
            <ellipse cx="0" cy="-2.25" rx="1.05" ry="1.9" transform="rotate(288)" />
            <circle cx="0" cy="0" r="0.7" fill="#de2910" />
          </g>
        </svg>
      );

    case "ja-JP":
      return (
        <svg
          class="prism-flag-svg is-bordered"
          width={width}
          height={height}
          viewBox="0 0 18 12"
          aria-hidden="true"
        >
          <rect width="18" height="12" rx="1.8" fill="#ffffff" />
          <circle cx="9" cy="6" r="3.45" fill="#bc002d" />
        </svg>
      );

    case "ko-KR":
      return (
        <svg
          class="prism-flag-svg is-bordered"
          width={width}
          height={height}
          viewBox="0 0 18 12"
          aria-hidden="true"
        >
          <rect width="18" height="12" rx="1.8" fill="#ffffff" />
          {/* Four simplified corner trigrams */}
          <g stroke="#111111" stroke-width="0.65" stroke-linecap="butt">
            <line x1="2.4" y1="3.4" x2="4.4" y2="1.7" />
            <line x1="3.0" y1="4.1" x2="5.0" y2="2.4" />
            <line x1="13.6" y1="1.7" x2="15.6" y2="3.4" />
            <line x1="13.0" y1="2.4" x2="15.0" y2="4.1" />
            <line x1="2.4" y1="8.6" x2="4.4" y2="10.3" />
            <line x1="3.0" y1="7.9" x2="5.0" y2="9.6" />
            <line x1="13.6" y1="10.3" x2="15.6" y2="8.6" />
            <line x1="13.0" y1="9.6" x2="15.0" y2="7.9" />
          </g>
          {/* Red & blue Taegeuk */}
          <circle cx="9" cy="6" r="2.75" fill="#cd2e3a" />
          <path d="M6.25,6 A2.75,2.75 0 0,0 11.75,6 A1.375,1.375 0 0,1 9,6 A1.375,1.375 0 0,0 6.25,6 Z" fill="#0047a0" />
        </svg>
      );
  }
}
