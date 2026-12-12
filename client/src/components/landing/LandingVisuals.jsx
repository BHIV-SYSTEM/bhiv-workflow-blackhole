"use client"

import { motion } from "framer-motion"

export function HeroDashboardVisual({ isUniverse = false }) {
  const accentPrimary = isUniverse ? "#C084FC" : "#10B981"
  const accentSecondary = isUniverse ? "#38BDF8" : "#8B5CF6"
  const ringEnd = isUniverse ? "#22D3EE" : "#34D399"

  return (
    <svg
      viewBox="0 0 800 520"
      fill="none"
      role="img"
      aria-label="Niyantran Command Center live dashboard preview"
      className="w-full h-auto block select-none"
    >
      <defs>
        <linearGradient id="hero-bg" x1="0" y1="0" x2="800" y2="520" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0B1120" />
          <stop offset="55%" stopColor="#0F172A" />
          <stop offset="100%" stopColor="#131B2E" />
        </linearGradient>
        <radialGradient id="hero-glow-1" cx="0.22" cy="0.25" r="0.55">
          <stop offset="0%" stopColor={accentPrimary} stopOpacity="0.34" />
          <stop offset="100%" stopColor={accentPrimary} stopOpacity="0" />
        </radialGradient>
        <radialGradient id="hero-glow-2" cx="0.82" cy="0.75" r="0.55">
          <stop offset="0%" stopColor={accentSecondary} stopOpacity="0.34" />
          <stop offset="100%" stopColor={accentSecondary} stopOpacity="0" />
        </radialGradient>
        <linearGradient id="hero-chart-line" x1="230" y1="310" x2="620" y2="210" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={accentPrimary} />
          <stop offset="55%" stopColor="#22D3EE" />
          <stop offset="100%" stopColor="#A855F7" />
        </linearGradient>
        <linearGradient id="hero-chart-area" x1="0" y1="205" x2="0" y2="345" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={accentPrimary} stopOpacity="0.36" />
          <stop offset="100%" stopColor={accentPrimary} stopOpacity="0" />
        </linearGradient>
        <linearGradient id="hero-ring" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={accentPrimary} />
          <stop offset="100%" stopColor={ringEnd} />
        </linearGradient>
        <pattern id="hero-dots" width="24" height="24" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1" fill="#94A3B8" fillOpacity="0.16" />
        </pattern>
      </defs>

      {/* Canvas Backdrop */}
      <rect width="800" height="520" rx="24" fill="url(#hero-bg)" />
      <rect width="800" height="520" rx="24" fill="url(#hero-glow-1)" />
      <rect width="800" height="520" rx="24" fill="url(#hero-glow-2)" />
      <rect width="800" height="520" rx="24" fill="url(#hero-dots)" />

      {/* Main Dashboard Frame */}
      <rect
        x="44"
        y="42"
        width="712"
        height="436"
        rx="18"
        fill="#0F172A"
        fillOpacity="0.92"
        stroke="#334155"
        strokeOpacity="0.7"
        strokeWidth="1.5"
      />

      {/* Top Window Bar */}
      <path
        d="M44 60C44 50.0589 52.0589 42 62 42H738C747.941 42 756 50.0589 756 60V84H44V60Z"
        fill="#1E293B"
        fillOpacity="0.85"
      />
      <circle cx="72" cy="63" r="5" fill="#EF4444" />
      <circle cx="90" cy="63" r="5" fill="#F59E0B" />
      <circle cx="108" cy="63" r="5" fill="#10B981" />
      <rect x="270" y="54" width="260" height="18" rx="9" fill="#0F172A" stroke="#334155" strokeWidth="1" />
      <motion.circle
        cx="285"
        cy="63"
        r="3.5"
        fill={accentPrimary}
        animate={{ opacity: [0.4, 1, 0.4] }}
        transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut" }}
      />
      <text x="298" y="67" fill="#94A3B8" fontFamily="Inter, sans-serif" fontSize="10" fontWeight="600">
        niyantran.blackholeinfiverse.com/dashboard
      </text>

      {/* Left Sidebar */}
      <rect x="44" y="84" width="148" height="394" fill="#0B1221" fillOpacity="0.9" />
      <line x1="192" y1="84" x2="192" y2="478" stroke="#1E293B" strokeWidth="1.5" />

      {/* Brand Pill */}
      <rect
        x="60"
        y="102"
        width="116"
        height="32"
        rx="10"
        fill={accentPrimary}
        fillOpacity="0.16"
        stroke={accentPrimary}
        strokeOpacity="0.45"
      />
      <circle cx="78" cy="118" r="7" fill={accentPrimary} />
      <text x="92" y="122" fill="#ECFDF5" fontFamily="Space Grotesk, sans-serif" fontSize="11" fontWeight="700">
        NIYANTRAN
      </text>

      {/* Sidebar Nav Items */}
      <rect x="60" y="152" width="116" height="28" rx="8" fill={accentPrimary} />
      <text x="76" y="170" fill="#022C22" fontFamily="Inter, sans-serif" fontSize="10.5" fontWeight="700">
        Command Center
      </text>
      <rect x="60" y="190" width="116" height="24" rx="7" fill="#1E293B" fillOpacity="0.6" />
      <rect x="74" y="199" width="66" height="6" rx="3" fill="#64748B" />
      <rect x="60" y="224" width="116" height="24" rx="7" fill="#1E293B" fillOpacity="0.35" />
      <rect x="74" y="233" width="80" height="6" rx="3" fill="#475569" />
      <rect x="60" y="258" width="116" height="24" rx="7" fill="#1E293B" fillOpacity="0.35" />
      <rect x="74" y="267" width="58" height="6" rx="3" fill="#475569" />
      <rect x="60" y="292" width="116" height="24" rx="7" fill="#1E293B" fillOpacity="0.35" />
      <rect x="74" y="301" width="72" height="6" rx="3" fill="#475569" />

      {/* Sidebar Bottom Status Card */}
      <rect x="60" y="394" width="116" height="64" rx="12" fill="#1E293B" fillOpacity="0.7" stroke="#334155" />
      <motion.circle
        cx="76"
        cy="414"
        r="5"
        fill="#10B981"
        animate={{ scale: [1, 1.35, 1], opacity: [0.7, 1, 0.7] }}
        transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
      />
      <text x="87" y="418" fill="#E2E8F0" fontFamily="Inter, sans-serif" fontSize="9.5" fontWeight="600">
        Agent Connected
      </text>
      <rect x="72" y="432" width="90" height="6" rx="3" fill="#334155" />
      <motion.rect
        x="72"
        y="432"
        height="6"
        rx="3"
        fill={accentPrimary}
        initial={{ width: 12 }}
        animate={{ width: [52, 82, 72] }}
        transition={{ duration: 3.5, repeat: Infinity, repeatType: "reverse", ease: "easeInOut" }}
      />

      {/* Top KPI Cards Row */}
      <motion.g
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.15 }}
      >
        <rect x="212" y="102" width="164" height="78" rx="12" fill="#1E293B" fillOpacity="0.72" stroke="#334155" />
        <text x="228" y="123" fill="#94A3B8" fontFamily="Inter, sans-serif" fontSize="10" fontWeight="600">
          PRODUCTIVITY SCORE
        </text>
        <text x="228" y="156" fill="#34D399" fontFamily="Space Grotesk, sans-serif" fontSize="26" fontWeight="700">
          91.4%
        </text>
        <rect x="312" y="140" width="50" height="20" rx="10" fill="#10B981" fillOpacity="0.2" />
        <text x="322" y="154" fill="#34D399" fontFamily="Inter, sans-serif" fontSize="9.5" fontWeight="700">
          +8.2%
        </text>

        <rect x="390" y="102" width="164" height="78" rx="12" fill="#1E293B" fillOpacity="0.72" stroke="#334155" />
        <text x="406" y="123" fill="#94A3B8" fontFamily="Inter, sans-serif" fontSize="10" fontWeight="600">
          ACTIVE WORK HOURS
        </text>
        <text x="406" y="156" fill="#F8FAFC" fontFamily="Space Grotesk, sans-serif" fontSize="26" fontWeight="700">
          8h 24m
        </text>
        <motion.circle
          cx="534"
          cy="148"
          r="10"
          fill="#8B5CF6"
          fillOpacity="0.25"
          animate={{ scale: [1, 1.25, 1] }}
          transition={{ duration: 2.6, repeat: Infinity, ease: "easeInOut" }}
        />
        <circle cx="534" cy="148" r="4" fill="#A855F7" />

        <rect x="568" y="102" width="168" height="78" rx="12" fill="#1E293B" fillOpacity="0.72" stroke="#334155" />
        <text x="584" y="123" fill="#94A3B8" fontFamily="Inter, sans-serif" fontSize="10" fontWeight="600">
          AI REVIEWS PASSED
        </text>
        <text x="584" y="156" fill="#38BDF8" fontFamily="Space Grotesk, sans-serif" fontSize="26" fontWeight="700">
          24 / 26
        </text>
      </motion.g>

      {/* Main Chart Panel */}
      <rect x="212" y="196" width="356" height="176" rx="14" fill="#1E293B" fillOpacity="0.65" stroke="#334155" />
      <text x="230" y="220" fill="#F1F5F9" fontFamily="Space Grotesk, sans-serif" fontSize="12" fontWeight="700">
        Live Telemetry &amp; Productivity Wave
      </text>
      <rect x="488" y="206" width="64" height="20" rx="10" fill="#10B981" fillOpacity="0.18" />
      <motion.circle
        cx="500"
        cy="216"
        r="3.2"
        fill="#34D399"
        animate={{ opacity: [1, 0.25, 1] }}
        transition={{ duration: 1.2, repeat: Infinity }}
      />
      <text x="508" y="219" fill="#34D399" fontFamily="Inter, sans-serif" fontSize="9.5" fontWeight="700">
        LIVE
      </text>

      {/* Chart Grid Lines */}
      <line x1="230" y1="252" x2="550" y2="252" stroke="#334155" strokeDasharray="4 4" strokeOpacity="0.6" />
      <line x1="230" y1="292" x2="550" y2="292" stroke="#334155" strokeDasharray="4 4" strokeOpacity="0.6" />
      <line x1="230" y1="332" x2="550" y2="332" stroke="#334155" strokeDasharray="4 4" strokeOpacity="0.6" />

      {/* Area + Animated Self-Drawing Spline Curve */}
      <motion.path
        d="M230 326 C270 318, 290 282, 330 288 C370 294, 395 245, 435 252 C475 259, 505 224, 550 232 L550 348 L230 348 Z"
        fill="url(#hero-chart-area)"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.9, delay: 0.35 }}
      />
      <motion.path
        d="M230 326 C270 318, 290 282, 330 288 C370 294, 395 245, 435 252 C475 259, 505 224, 550 232"
        stroke="url(#hero-chart-line)"
        strokeWidth="3.5"
        strokeLinecap="round"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 1.35, delay: 0.2, ease: "easeOut" }}
      />
      <motion.circle
        cx="435"
        cy="252"
        r="5.5"
        fill="#22D3EE"
        stroke="#0F172A"
        strokeWidth="2"
        animate={{ scale: [1, 1.35, 1] }}
        transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
      />
      <motion.circle
        cx="550"
        cy="232"
        r="6"
        fill="#A855F7"
        stroke="#0F172A"
        strokeWidth="2"
        animate={{ scale: [1, 1.4, 1], opacity: [0.85, 1, 0.85] }}
        transition={{ duration: 2, repeat: Infinity, ease: "easeInOut", delay: 0.4 }}
      />

      {/* Right Circular Progress Panel */}
      <rect x="582" y="196" width="154" height="176" rx="14" fill="#1E293B" fillOpacity="0.65" stroke="#334155" />
      <text x="600" y="220" fill="#F1F5F9" fontFamily="Space Grotesk, sans-serif" fontSize="11.5" fontWeight="700">
        Sprint Goal
      </text>
      <circle cx="659" cy="282" r="42" stroke="#334155" strokeWidth="9" fill="none" />
      <motion.circle
        cx="659"
        cy="282"
        r="42"
        stroke="url(#hero-ring)"
        strokeWidth="9"
        strokeLinecap="round"
        strokeDasharray="264"
        transform="rotate(-90 659 282)"
        fill="none"
        initial={{ strokeDashoffset: 264 }}
        animate={{ strokeDashoffset: 40 }}
        transition={{ duration: 1.4, delay: 0.3, ease: "easeOut" }}
      />
      <text x="659" y="286" textAnchor="middle" fill="#F8FAFC" fontFamily="Space Grotesk, sans-serif" fontSize="18" fontWeight="700">
        85%
      </text>
      <text x="659" y="346" textAnchor="middle" fill="#94A3B8" fontFamily="Inter, sans-serif" fontSize="9.5" fontWeight="600">
        High Performance Tier
      </text>

      {/* Bottom Roster Strip */}
      <rect x="212" y="388" width="524" height="70" rx="12" fill="#1E293B" fillOpacity="0.72" stroke="#334155" />
      <rect x="228" y="402" width="148" height="16" rx="6" fill="#10B981" fillOpacity="0.18" />
      <text x="238" y="413" fill="#34D399" fontFamily="Inter, sans-serif" fontSize="9" fontWeight="700">
        GREEN TIER (&#8805;80%)
      </text>
      <rect x="388" y="402" width="156" height="16" rx="6" fill="#F59E0B" fillOpacity="0.18" />
      <text x="398" y="413" fill="#FBBF24" fontFamily="Inter, sans-serif" fontSize="9" fontWeight="700">
        MODERATE (65-79%)
      </text>
      <rect x="556" y="402" width="160" height="16" rx="6" fill="#991B1B" fillOpacity="0.85" />
      <text x="568" y="413" fill="#FFFFFF" fontFamily="Inter, sans-serif" fontSize="9" fontWeight="700">
        LOW TIER (&lt;65%)
      </text>

      <rect x="228" y="430" width="210" height="10" rx="5" fill="#334155" />
      <motion.rect
        x="228"
        y="430"
        height="10"
        rx="5"
        fill={accentPrimary}
        initial={{ width: 0 }}
        animate={{ width: 176 }}
        transition={{ duration: 1.1, delay: 0.45, ease: "easeOut" }}
      />
      <rect x="454" y="430" width="262" height="10" rx="5" fill="#334155" />
      <motion.rect
        x="454"
        y="430"
        height="10"
        rx="5"
        fill={accentSecondary}
        initial={{ width: 0 }}
        animate={{ width: 180 }}
        transition={{ duration: 1.1, delay: 0.6, ease: "easeOut" }}
      />
    </svg>
  )
}

export function AgentAttendanceVisual({ isUniverse = false }) {
  const shieldColor = isUniverse ? "#C084FC" : "#10B981"
  const radarColor = isUniverse ? "#22D3EE" : "#10B981"

  return (
    <svg
      viewBox="0 0 680 480"
      fill="none"
      role="img"
      aria-label="Niyantran Desktop Agent and Geofence Attendance verification"
      className="w-full h-auto block select-none"
    >
      <defs>
        <linearGradient id="agent-bg" x1="0" y1="0" x2="680" y2="480" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0A101F" />
          <stop offset="100%" stopColor="#111C33" />
        </linearGradient>
        <radialGradient id="agent-glow-cyan" cx="0.72" cy="0.35" r="0.5">
          <stop offset="0%" stopColor="#06B6D4" stopOpacity="0.3" />
          <stop offset="100%" stopColor="#06B6D4" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="agent-glow-green" cx="0.3" cy="0.65" r="0.5">
          <stop offset="0%" stopColor={shieldColor} stopOpacity="0.3" />
          <stop offset="100%" stopColor={shieldColor} stopOpacity="0" />
        </radialGradient>
      </defs>

      <rect width="680" height="480" rx="22" fill="url(#agent-bg)" />
      <rect width="680" height="480" rx="22" fill="url(#agent-glow-cyan)" />
      <rect width="680" height="480" rx="22" fill="url(#agent-glow-green)" />

      {/* Expanding Geofence Radar Pulse Rings */}
      <motion.circle
        cx="495"
        cy="210"
        r="54"
        stroke={radarColor}
        strokeWidth="2"
        fill="none"
        animate={{ r: [54, 134], opacity: [0.65, 0] }}
        transition={{ duration: 2.8, repeat: Infinity, ease: "easeOut" }}
      />
      <motion.circle
        cx="495"
        cy="210"
        r="54"
        stroke={radarColor}
        strokeWidth="1.5"
        fill="none"
        animate={{ r: [54, 134], opacity: [0.5, 0] }}
        transition={{ duration: 2.8, repeat: Infinity, ease: "easeOut", delay: 1.4 }}
      />

      <circle cx="495" cy="210" r="130" stroke={radarColor} strokeOpacity="0.18" strokeWidth="1.5" strokeDasharray="6 6" />
      <circle cx="495" cy="210" r="92" stroke={radarColor} strokeOpacity="0.34" strokeWidth="1.5" />
      <circle cx="495" cy="210" r="54" fill={radarColor} fillOpacity="0.14" stroke="#34D399" strokeWidth="2" />

      {/* Bobbing Location Pin */}
      <motion.g
        animate={{ y: [-4, 4, -4] }}
        transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
      >
        <path
          d="M495 168C479.5 168 467 180.5 467 196C467 216.5 495 246 495 246C495 246 523 216.5 523 196C523 180.5 510.5 168 495 168Z"
          fill={radarColor}
        />
        <circle cx="495" cy="196" r="10" fill="#064E3B" />
        <circle cx="495" cy="196" r="4.5" fill="#ECFDF5" />
      </motion.g>

      {/* Verified Office Badge */}
      <rect x="415" y="280" width="160" height="36" rx="18" fill="#0F172A" stroke={radarColor} strokeWidth="1.5" />
      <motion.circle
        cx="436"
        cy="298"
        r="6"
        fill="#10B981"
        animate={{ scale: [1, 1.3, 1] }}
        transition={{ duration: 1.8, repeat: Infinity }}
      />
      <text x="450" y="302" fill="#ECFDF5" fontFamily="Inter, sans-serif" fontSize="11" fontWeight="700">
        Office Geofence OK
      </text>

      {/* Laptop Frame */}
      <rect x="46" y="76" width="320" height="224" rx="16" fill="#0F172A" stroke="#334155" strokeWidth="2" />
      <rect x="62" y="92" width="288" height="192" rx="10" fill="#1E293B" fillOpacity="0.72" />
      <path d="M26 300H386L370 322H42L26 300Z" fill="#334155" />
      <rect x="166" y="304" width="80" height="5" rx="2.5" fill="#64748B" />

      {/* Animated Privacy Shield + Self-Drawing Checkmark */}
      <motion.g
        animate={{ scale: [1, 1.04, 1] }}
        transition={{ duration: 3.4, repeat: Infinity, ease: "easeInOut" }}
        style={{ transformOrigin: "206px 169px" }}
      >
        <path
          d="M206 118L244 134V166C244 191 227.5 213 206 220C184.5 213 168 191 168 166V134L206 118Z"
          fill={shieldColor}
          fillOpacity="0.2"
          stroke={shieldColor}
          strokeWidth="2.5"
        />
        <motion.path
          d="M192 169L202 179L222 157"
          stroke="#34D399"
          strokeWidth="4"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={{ pathLength: 0 }}
          whileInView={{ pathLength: 1 }}
          viewport={{ once: true }}
          transition={{ duration: 0.9, delay: 0.25 }}
        />
      </motion.g>
      <text x="206" y="246" textAnchor="middle" fill="#F8FAFC" fontFamily="Space Grotesk, sans-serif" fontSize="13" fontWeight="700">
        Niyantran Desktop Agent
      </text>
      <text x="206" y="264" textAnchor="middle" fill="#94A3B8" fontFamily="Inter, sans-serif" fontSize="10" fontWeight="500">
        Privacy-Enforced Telemetry • Zero Raw URLs
      </text>

      {/* Bottom Telemetry Strip */}
      <rect x="46" y="352" width="588" height="82" rx="14" fill="#0F172A" fillOpacity="0.92" stroke="#334155" strokeWidth="1.5" />
      <rect x="68" y="370" width="134" height="46" rx="10" fill="#1E293B" />
      <text x="82" y="388" fill="#94A3B8" fontFamily="Inter, sans-serif" fontSize="9" fontWeight="600">
        ATTENDANCE
      </text>
      <text x="82" y="406" fill="#34D399" fontFamily="Space Grotesk, sans-serif" fontSize="14" fontWeight="700">
        09:30 AM IST
      </text>

      <rect x="216" y="370" width="134" height="46" rx="10" fill="#1E293B" />
      <text x="230" y="388" fill="#94A3B8" fontFamily="Inter, sans-serif" fontSize="9" fontWeight="600">
        WORK MODE
      </text>
      <text x="230" y="406" fill="#38BDF8" fontFamily="Space Grotesk, sans-serif" fontSize="14" fontWeight="700">
        Office / WFH
      </text>

      <rect x="364" y="370" width="250" height="46" rx="10" fill="#1E293B" />
      <text x="378" y="388" fill="#94A3B8" fontFamily="Inter, sans-serif" fontSize="9" fontWeight="600">
        SIGNAL INTEGRITY
      </text>
      <rect x="378" y="398" width="190" height="8" rx="4" fill="#334155" />
      <motion.rect
        x="378"
        y="398"
        height="8"
        rx="4"
        fill={shieldColor}
        initial={{ width: 40 }}
        animate={{ width: [152, 184, 168] }}
        transition={{ duration: 3, repeat: Infinity, repeatType: "reverse", ease: "easeInOut" }}
      />
    </svg>
  )
}

export function ParikshakReportsVisual({ isUniverse = false }) {
  const scanColor = isUniverse ? "#22D3EE" : "#A855F7"

  return (
    <svg
      viewBox="0 0 680 480"
      fill="none"
      role="img"
      aria-label="Parikshak AI Evaluator and Consolidated Team Report tiers"
      className="w-full h-auto block select-none"
    >
      <defs>
        <linearGradient id="parikshak-bg" x1="0" y1="0" x2="680" y2="480" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0D111D" />
          <stop offset="100%" stopColor="#17132B" />
        </linearGradient>
        <radialGradient id="parikshak-glow-p" cx="0.28" cy="0.28" r="0.52">
          <stop offset="0%" stopColor="#A855F7" stopOpacity="0.34" />
          <stop offset="100%" stopColor="#A855F7" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="parikshak-glow-e" cx="0.78" cy="0.75" r="0.52">
          <stop offset="0%" stopColor="#10B981" stopOpacity="0.3" />
          <stop offset="100%" stopColor="#10B981" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="parikshak-scan" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={scanColor} stopOpacity="0" />
          <stop offset="50%" stopColor={scanColor} stopOpacity="0.28" />
          <stop offset="100%" stopColor={scanColor} stopOpacity="0" />
        </linearGradient>
        <clipPath id="parikshak-code-clip">
          <rect x="64" y="104" width="344" height="114" rx="10" />
        </clipPath>
      </defs>

      <rect width="680" height="480" rx="22" fill="url(#parikshak-bg)" />
      <rect width="680" height="480" rx="22" fill="url(#parikshak-glow-p)" />
      <rect width="680" height="480" rx="22" fill="url(#parikshak-glow-e)" />

      {/* Back Panel: Parikshak AI Code Review */}
      <rect x="44" y="42" width="384" height="230" rx="16" fill="#0F172A" stroke="#475569" strokeOpacity="0.7" strokeWidth="1.5" />
      <rect x="64" y="62" width="164" height="24" rx="12" fill="#8B5CF6" fillOpacity="0.22" stroke="#A855F7" strokeOpacity="0.6" />
      <text x="80" y="78" fill="#E9D5FF" fontFamily="Inter, sans-serif" fontSize="10.5" fontWeight="700">
        Parikshak AI Evaluator
      </text>

      <motion.g
        animate={{ scale: [1, 1.05, 1] }}
        transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
        style={{ transformOrigin: "369px 74px" }}
      >
        <rect x="330" y="62" width="78" height="24" rx="12" fill="#10B981" fillOpacity="0.24" />
        <text x="344" y="78" fill="#34D399" fontFamily="Inter, sans-serif" fontSize="10.5" fontWeight="700">
          94 / 100
        </text>
      </motion.g>

      {/* Code Block with Sweeping AI Scan Beam */}
      <rect x="64" y="104" width="344" height="114" rx="10" fill="#1E293B" fillOpacity="0.7" />
      <g clipPath="url(#parikshak-code-clip)">
        <rect x="80" y="122" width="120" height="8" rx="4" fill="#34D399" />
        <rect x="210" y="122" width="90" height="8" rx="4" fill="#64748B" />
        <rect x="80" y="142" width="190" height="8" rx="4" fill="#A855F7" fillOpacity="0.85" />
        <rect x="80" y="162" width="250" height="8" rx="4" fill="#38BDF8" fillOpacity="0.8" />
        <rect x="80" y="182" width="150" height="8" rx="4" fill="#475569" />
        <motion.rect
          x="64"
          width="344"
          height="32"
          fill="url(#parikshak-scan)"
          animate={{ y: [96, 200, 96] }}
          transition={{ duration: 3.6, repeat: Infinity, ease: "easeInOut" }}
        />
      </g>
      <text x="64" y="246" fill="#94A3B8" fontFamily="Inter, sans-serif" fontSize="10" fontWeight="600">
        GitHub App Preflight Verified • Instant Rubric Feedback
      </text>

      {/* Front Card: Team Report Tier Matrix */}
      <rect x="148" y="198" width="488" height="242" rx="16" fill="#0F172A" fillOpacity="0.96" stroke="#334155" strokeWidth="1.8" />
      <text x="172" y="228" fill="#F8FAFC" fontFamily="Space Grotesk, sans-serif" fontSize="13" fontWeight="700">
        Consolidated Progress &amp; Performance Matrix
      </text>
      <rect x="524" y="212" width="90" height="22" rx="8" fill="#10B981" fillOpacity="0.2" />
      <text x="537" y="227" fill="#34D399" fontFamily="Inter, sans-serif" fontSize="9.5" fontWeight="700">
        .XLSX / .PDF
      </text>

      {/* Staggered Animated Rows */}
      <motion.g
        initial={{ opacity: 0, x: -12 }}
        whileInView={{ opacity: 1, x: 0 }}
        viewport={{ once: true }}
        transition={{ duration: 0.45, delay: 0.1 }}
      >
        <rect x="172" y="248" width="440" height="44" rx="10" fill="#064E3B" fillOpacity="0.55" stroke="#10B981" strokeOpacity="0.5" />
        <text x="190" y="274" fill="#D1FAE5" fontFamily="Inter, sans-serif" fontSize="11" fontWeight="700">
          High Tier (&#8805;80%)
        </text>
        <motion.rect
          x="340"
          y="259"
          width="76"
          height="22"
          rx="6"
          fill="#6B21A8"
          animate={{ opacity: [0.85, 1, 0.85] }}
          transition={{ duration: 2.2, repeat: Infinity }}
        />
        <text x="352" y="274" fill="#FFFFFF" fontFamily="Inter, sans-serif" fontSize="10" fontWeight="700">
          9h 10m
        </text>
        <text x="444" y="274" fill="#6EE7B7" fontFamily="Space Grotesk, sans-serif" fontSize="13" fontWeight="700">
          92% • 4.8★
        </text>
      </motion.g>

      <motion.g
        initial={{ opacity: 0, x: -12 }}
        whileInView={{ opacity: 1, x: 0 }}
        viewport={{ once: true }}
        transition={{ duration: 0.45, delay: 0.22 }}
      >
        <rect x="172" y="304" width="440" height="44" rx="10" fill="#78350F" fillOpacity="0.5" stroke="#F59E0B" strokeOpacity="0.55" />
        <text x="190" y="330" fill="#FEF3C7" fontFamily="Inter, sans-serif" fontSize="11" fontWeight="700">
          Moderate (65-79%)
        </text>
        <motion.rect
          x="340"
          y="315"
          width="76"
          height="22"
          rx="6"
          fill="#1D4ED8"
          animate={{ opacity: [0.85, 1, 0.85] }}
          transition={{ duration: 2.2, repeat: Infinity, delay: 0.5 }}
        />
        <text x="356" y="330" fill="#FFFFFF" fontFamily="Inter, sans-serif" fontSize="10" fontWeight="700">
          Keys: -
        </text>
        <text x="444" y="330" fill="#FDE68A" fontFamily="Space Grotesk, sans-serif" fontSize="13" fontWeight="700">
          71% • 3.7★
        </text>
      </motion.g>

      <motion.g
        initial={{ opacity: 0, x: -12 }}
        whileInView={{ opacity: 1, x: 0 }}
        viewport={{ once: true }}
        transition={{ duration: 0.45, delay: 0.34 }}
      >
        <rect x="172" y="360" width="440" height="44" rx="10" fill="#991B1B" stroke="#EF4444" strokeOpacity="0.5" />
        <text x="190" y="386" fill="#FFFFFF" fontFamily="Inter, sans-serif" fontSize="11" fontWeight="700">
          Low Tier (&lt;65%)
        </text>
        <motion.rect
          x="340"
          y="371"
          width="76"
          height="22"
          rx="6"
          fill="#7F1D1D"
          stroke="#FCA5A5"
          strokeOpacity="0.45"
          animate={{ opacity: [0.85, 1, 0.85] }}
          transition={{ duration: 2.2, repeat: Infinity, delay: 1 }}
        />
        <text x="352" y="386" fill="#FFFFFF" fontFamily="Inter, sans-serif" fontSize="10" fontWeight="700">
          0h 40m
        </text>
        <text x="444" y="386" fill="#FEE2E2" fontFamily="Space Grotesk, sans-serif" fontSize="13" fontWeight="700">
          49% • 0.0★
        </text>
      </motion.g>
    </svg>
  )
}

