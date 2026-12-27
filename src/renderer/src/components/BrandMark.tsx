import { useId } from 'react'

/**
 * 品牌标识（与 build/icon.png 同一套视觉）：墨绿圆角底 + 三张叠放的素材卡片
 * + 右下角琥珀色播放徽章。用于各页面顶部的应用标识位。
 */
export function BrandMark({ className = 'h-8 w-8' }: { className?: string }): React.JSX.Element {
  const uid = useId()
  const bgId = `${uid}-bg`
  const amberId = `${uid}-amber`
  const photoId = `${uid}-photo`
  return (
    <svg
      viewBox="0 0 64 64"
      className={className}
      role="img"
      aria-label="素材工作台"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id={bgId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2b8a72" />
          <stop offset="1" stopColor="#0d352d" />
        </linearGradient>
        <linearGradient id={amberId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffdc7a" />
          <stop offset="1" stopColor="#ffa51c" />
        </linearGradient>
        <clipPath id={photoId}>
          <rect x="24.4" y="23.6" width="15.2" height="13.3" rx="1.7" />
        </clipPath>
      </defs>
      <rect x="0" y="0" width="64" height="64" rx="14.8" fill={`url(#${bgId})`} />
      <rect
        x="15.4"
        y="15.4"
        width="19.4"
        height="25.1"
        rx="3.1"
        fill="#9be3cd"
        transform="rotate(-14 25.1 27.9)"
      />
      <rect
        x="29.2"
        y="15.4"
        width="19.4"
        height="25.1"
        rx="3.1"
        fill="#f4ecdb"
        transform="rotate(14 38.9 27.9)"
      />
      <rect x="21.6" y="19.6" width="20.8" height="26.5" rx="3.3" fill="#fffdf8" />
      <rect x="24.4" y="23.6" width="15.2" height="13.3" rx="1.7" fill="#d9f2e8" />
      <g clipPath={`url(#${photoId})`}>
        <circle cx="35.4" cy="28.2" r="2.05" fill="#ffbe45" />
        <circle cx="27.9" cy="39.2" r="6.4" fill="#6cc6aa" />
        <circle cx="36.2" cy="39.4" r="6.4" fill="#1f7a63" />
      </g>
      <rect x="24.2" y="39.3" width="7.9" height="1.35" rx="0.675" fill="#d3c7ae" />
      <rect x="24.2" y="40.9" width="5" height="1.35" rx="0.675" fill="#e2d8c2" />
      <circle cx="42.75" cy="42.5" r="7.6" fill="#123f35" />
      <circle cx="42.75" cy="42.5" r="6.2" fill={`url(#${amberId})`} />
      <path d="M41.15 39.04 L41.15 45.96 L46.14 42.5 Z" fill="#0f352c" />
    </svg>
  )
}
