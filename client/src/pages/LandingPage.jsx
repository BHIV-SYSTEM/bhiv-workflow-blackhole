"use client"

import { useEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import {
  motion,
  AnimatePresence,
  MotionConfig,
  useInView,
  useScroll,
  useSpring,
} from "framer-motion"
import {
  ArrowRight,
  ArrowUp,
  BarChart3,
  Bot,
  CheckCircle2,
  ChevronDown,
  Clock,
  FileSpreadsheet,
  Lock,
  MapPin,
  Menu,
  Monitor,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  TrendingUp,
  Users,
  Workflow,
  X,
  Zap,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { useTheme } from "@/components/theme-provider"
import UniverseBackground from "@/components/UniverseBackground"
import {
  HeroDashboardVisual,
  AgentAttendanceVisual,
  ParikshakReportsVisual,
} from "@/components/landing/LandingVisuals"

const THEME_OPTIONS = [
  { id: "light", label: "Light", icon: Sun },
  { id: "dark", label: "Dark", icon: Moon },
  { id: "universe", label: "Universe", icon: Sparkles },
]

const NAV_LINKS = [
  { label: "Features", href: "#features" },
  { label: "Platform", href: "#showcase" },
  { label: "Workflow", href: "#workflow" },
  { label: "FAQ", href: "#faq" },
]

const CAPABILITY_MARQUEE = [
  "3-Tier Geofence Attendance",
  "Parikshak AI Repo Preflight",
  "Privacy-First Desktop Agent",
  "8h Regular + 1.5x OT Salary",
  "Color-Coded .XLSX & .PDF Reports",
  "IST-Canonical Telemetry",
  "Role-Isolated Workspaces",
]

const BENTO_FEATURES = [
  {
    id: "telemetry",
    badge: "Desktop Agent",
    title: "Privacy-First Activity Telemetry",
    description:
      "Lightweight Windows desktop agent tracks active hours, idle recovery, and application focus without capturing raw URLs or private content.",
    icon: Monitor,
    metric: "5s Cadence",
    span: "md:col-span-2",
    previewType: "telemetry",
  },
  {
    id: "geofence",
    badge: "Attendance",
    title: "3-Tier Geofence & Network Verification",
    description:
      "Seamless Start Day with GPS accuracy, office IP attestation, and transparent WFH remote verification.",
    icon: MapPin,
    metric: "IST Synced",
    span: "md:col-span-1",
    previewType: "geofence",
  },
  {
    id: "parikshak",
    badge: "Parikshak AI",
    title: "Automated Task & Repo Preflight",
    description:
      "Instant GitHub App access verification, AI syllabus grounding, and qualitative work review right before submission.",
    icon: Bot,
    metric: "Instant Audit",
    span: "md:col-span-1",
    previewType: "parikshak",
  },
  {
    id: "reports",
    badge: "Leadership Reports",
    title: "Color-Coded Excel & PDF Team Matrix",
    description:
      "One-click consolidated exports with Green (>=80%), Moderate (65-79%), and Dark Red (<65%) performance tiers and cell-level highlights.",
    icon: FileSpreadsheet,
    metric: ".XLSX & .PDF",
    span: "md:col-span-2",
    previewType: "reports",
  },
]

const ROLE_TABS = [
  {
    id: "employee",
    label: "For Employees",
    icon: Users,
    headline: "Start your workday in one click and stay focused on outcomes.",
    summary:
      "Pair your Windows agent, review daily tasks, log morning Aims and evening Progress notes, and verify repository access with Parikshak before submitting.",
    highlights: [
      "One-click Start Day with GPS or office network attestation",
      "Real-time Day Productivity Score (0-100%) and hourly focus trend",
      "Live GitHub repository preflight check inside submission modal",
    ],
    ctaLabel: "Employee Sign In",
    ctaTo: "/login",
  },
  {
    id: "admin",
    label: "For Admins & Leads",
    icon: BarChart3,
    headline: "Full workforce visibility with zero manual spreadsheet chasing.",
    summary:
      "Monitor live team sessions, approve leave & attendance exceptions, track branch-wise productivity tiers, and export boardroom-ready Excel & PDF reports.",
    highlights: [
      "Consolidated Team Report with automated 0.0-5.0 qualitative ratings",
      "Unified Salary & Attendance calculation with 8h regular + 1.5x OT split",
      "Instant alerts for missing work logs, low active hours, or idle spikes",
    ],
    ctaLabel: "Admin Workspace",
    ctaTo: "/login",
  },
  {
    id: "tester",
    label: "For QA & Testers",
    icon: ShieldCheck,
    headline: "Evaluate deliverables faster with AI-grounded task verification.",
    summary:
      "Review submitted repositories, inspect Knowledge Admin product contexts, track tested queues, and surface quality alerts cleanly.",
    highlights: [
      "Structured QA queue with live repository accessibility status",
      "Product-scoped Knowledge Admin syllabus and grounding context",
      "Real-time tester alerts and submission status transitions",
    ],
    ctaLabel: "Tester Portal",
    ctaTo: "/login",
  },
]

const WORKFLOW_STEPS = [
  {
    step: "01",
    title: "Start Day & Pair Agent",
    description:
      "Employees sign in, verify location via geofence or office network, and connect the lightweight Niyantran Desktop Agent.",
    outcome: "Attendance & telemetry start cleanly without hardware GPS blockers.",
    icon: Zap,
  },
  {
    step: "02",
    title: "Execute Tasks & Log Progress",
    description:
      "Set daily Aims, work inside assigned tasks, and submit code with automatic Parikshak GitHub access preflight checks.",
    outcome: "Private or misconfigured repos are caught immediately before review.",
    icon: Workflow,
  },
  {
    step: "03",
    title: "AI Insights & Executive Reports",
    description:
      "Leadership gets live dashboards, qualitative ratings, and styled .xlsx / .pdf team performance reports in one click.",
    outcome: "Two-sheet Excel workbooks & landscape PDFs ready for leadership.",
    icon: TrendingUp,
  },
]

const SECURITY_PILLARS = [
  {
    icon: Lock,
    title: "Zero Raw URL Capture",
    desc: "Privacy filters redact personal messengers, mail, and drives before telemetry leaves the device.",
  },
  {
    icon: ShieldCheck,
    title: "Role-Gated Workspaces",
    desc: "Dedicated, strictly isolated routes and permissions for Admins, Employees, Testers, and Procurement.",
  },
  {
    icon: Clock,
    title: "IST-Canonical Accuracy",
    desc: "Unified telemetry timestamps and attendance bounds prevent timezone drift across local & cloud servers.",
  },
]

const FAQ_ITEMS = [
  {
    q: "Does the Niyantran Desktop Agent record raw browser URLs or personal chats?",
    a: "No. Privacy redaction runs before telemetry leaves the workstation — personal messengers, mail, and drives are masked as Private, and raw URLs are never stored.",
  },
  {
    q: "How does Start Day work on office desktops that do not have GPS?",
    a: "Niyantran uses a 3-tier verification chain: Office Network IP attestation for in-office workstations, device GPS geofencing for laptops, and transparent Remote WFH verification.",
  },
  {
    q: "How are team performance tiers color-coded in Progress Reports?",
    a: "Rows are automatically tiered into Green (>=80% High Performance), Yellow/Orange (65%–79% Moderate), and Dark Red (<65% Low Performance), with cell highlights for missing keystrokes, >8h/<1h active hours, and missing work logs.",
  },
  {
    q: "Does my selected theme carry over when I open Sign In or Register?",
    a: "Yes. Switching between Light, Dark, and Universe themes persists immediately to your browser preferences and stays synchronized across Sign In, Register, and your dashboard.",
  },
]

function AnimatedCounter({ target, suffix = "", duration = 1200 }) {
  const ref = useRef(null)
  const inView = useInView(ref, { once: true, amount: 0.5 })
  const [display, setDisplay] = useState(0)

  useEffect(() => {
    if (!inView) return
    let start = null
    let frameId

    const step = (ts) => {
      if (!start) start = ts
      const progress = Math.min(1, (ts - start) / duration)
      const eased = 1 - Math.pow(1 - progress, 3)
      setDisplay(Math.round(eased * target))
      if (progress < 1) {
        frameId = requestAnimationFrame(step)
      }
    }

    frameId = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frameId)
  }, [inView, target, duration])

  return (
    <span ref={ref}>
      {display}
      {suffix}
    </span>
  )
}

export default function LandingPage() {
  const { theme, setTheme } = useTheme()
  const [activeRole, setActiveRole] = useState("employee")
  const [activeStep, setActiveStep] = useState(0)
  const [openFaq, setOpenFaq] = useState(0)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [showBackToTop, setShowBackToTop] = useState(false)

  const { scrollYProgress } = useScroll()
  const smoothProgress = useSpring(scrollYProgress, {
    stiffness: 180,
    damping: 26,
    restDelta: 0.001,
  })

  useEffect(() => {
    const prevTitle = document.title
    document.title = "Niyantran — AI Workforce & Workflow Command Center"
    return () => {
      document.title = prevTitle
    }
  }, [])

  useEffect(() => {
    const onScroll = () => {
      setShowBackToTop(window.scrollY > 520)
    }
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
  }, [])

  const resolvedTheme =
    theme === "system"
      ? typeof window !== "undefined" &&
        window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : theme

  const isUniverse = resolvedTheme === "universe"
  const isDark = resolvedTheme === "dark"

  const currentRole =
    ROLE_TABS.find((r) => r.id === activeRole) || ROLE_TABS[0]

  const backdropGradient = isUniverse
    ? "bg-[radial-gradient(ellipse_at_top_left,hsl(275_95%_60%/0.26),transparent_55%),radial-gradient(ellipse_at_bottom_right,hsl(200_95%_62%/0.20),transparent_55%),radial-gradient(circle_at_60%_20%,hsl(288_86%_60%/0.14),transparent_45%)]"
    : isDark
      ? "bg-[radial-gradient(ellipse_at_top_left,hsl(var(--primary)/0.16),transparent_52%),radial-gradient(ellipse_at_bottom_right,hsl(var(--secondary)/0.14),transparent_55%)]"
      : "bg-[radial-gradient(ellipse_at_top_left,hsl(var(--primary)/0.13),transparent_55%),radial-gradient(ellipse_at_bottom_right,hsl(var(--secondary)/0.10),transparent_55%)]"

  const cardSurfaceClass = isUniverse
    ? "border-white/12 bg-card/80 shadow-[0_18px_50px_-15px_rgba(0,0,0,0.65)]"
    : isDark
      ? "border-white/10 bg-card/85 shadow-[0_18px_50px_-15px_rgba(0,0,0,0.55)]"
      : "border-slate-200/90 bg-card/90 shadow-[0_14px_40px_-14px_rgba(15,23,42,0.10)]"

  const heroHeadlineGradient = isUniverse
    ? "from-purple-400 via-fuchsia-400 to-cyan-400"
    : "from-emerald-500 via-teal-400 to-violet-500"

  const scrollToSection = (href) => {
    setMobileMenuOpen(false)
    const id = href.replace("#", "")
    const el = document.getElementById(id)
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" })
    }
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative min-h-screen w-full overflow-x-hidden bg-background text-foreground transition-colors duration-300">
        {/* Accessibility Skip Link */}
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2 focus:rounded-lg focus:gradient-primary focus:text-primary-foreground focus:font-semibold"
        >
          Skip to main content
        </a>

        {/* Top Scroll Progress Bar */}
        <motion.div
          aria-hidden="true"
          style={{ scaleX: smoothProgress, transformOrigin: "0%" }}
          className="fixed top-0 left-0 right-0 h-0.5 z-50 gradient-primary"
        />

        {/* Ambient Theme Backdrop (Light / Dark / Universe) */}
        <div className="fixed inset-0 pointer-events-none overflow-hidden z-0">
          {isUniverse && <UniverseBackground />}
          <div className={`absolute inset-0 transition-all duration-500 ${backdropGradient}`} />
          <div
            className="absolute inset-0 opacity-25 dark:opacity-20"
            style={{
              backgroundImage:
                "radial-gradient(circle at 1px 1px, hsl(var(--primary) / 0.22) 1px, transparent 0)",
              backgroundSize: "30px 30px",
            }}
          />
          <div className="absolute -top-28 -left-24 w-96 h-96 rounded-full bg-primary/15 blur-3xl animate-float-cyber" />
          <div
            className="absolute top-1/3 -right-28 w-96 h-96 rounded-full bg-secondary/15 blur-3xl animate-float-cyber"
            style={{ animationDelay: "2s" }}
          />
          <div
            className="absolute -bottom-28 left-1/3 w-80 h-80 rounded-full bg-accent/10 blur-3xl animate-float-cyber"
            style={{ animationDelay: "4s" }}
          />
        </div>

        {/* Sticky Glass Navbar */}
        <header className="sticky top-0 z-40 w-full border-b border-border/60 bg-background/75 backdrop-blur-xl transition-colors duration-300">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
            {/* Brand */}
            <Link to="/" className="inline-flex items-center gap-2.5 group shrink-0">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl gradient-primary text-primary-foreground shadow-glow-primary transition-transform duration-300 group-hover:scale-105">
                <ShieldCheck className="h-5 w-5" />
              </span>
              <div className="leading-tight">
                <span className="block text-base font-bold tracking-tight text-foreground">
                  Niyantran
                </span>
                <span className="block text-[10px] font-medium uppercase tracking-widest text-muted-foreground">
                  By Infiverse
                </span>
              </div>
            </Link>

            {/* Desktop Nav Links */}
            <nav
              aria-label="Primary navigation"
              className="hidden lg:flex items-center gap-7 text-sm font-medium text-muted-foreground"
            >
              {NAV_LINKS.map((item) => (
                <button
                  key={item.href}
                  type="button"
                  onClick={() => scrollToSection(item.href)}
                  className="hover:text-foreground transition-colors cursor-pointer"
                >
                  {item.label}
                </button>
              ))}
            </nav>

            {/* Right Controls: 3-Theme Switcher + Auth CTAs */}
            <div className="hidden md:flex items-center gap-3">
              <div
                role="group"
                aria-label="Theme switcher"
                className="inline-flex items-center p-1 rounded-full border border-border/80 bg-card/85 backdrop-blur-md shadow-sm"
              >
                {THEME_OPTIONS.map((opt) => {
                  const Icon = opt.icon
                  const active = resolvedTheme === opt.id
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setTheme(opt.id)}
                      aria-pressed={active}
                      className={`relative inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-semibold transition-all duration-200 cursor-pointer ${
                        active
                          ? "gradient-primary text-primary-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground hover:bg-muted/60"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{opt.label}</span>
                    </button>
                  )
                })}
              </div>

              <Button asChild variant="ghost" size="sm" className="font-semibold rounded-xl">
                <Link to="/login">Sign In</Link>
              </Button>
              <Button
                asChild
                size="sm"
                className="relative overflow-hidden group gradient-primary text-primary-foreground font-semibold rounded-xl shadow-glow-primary hover:brightness-105"
              >
                <Link to="/register">
                  <span className="absolute inset-0 bg-gradient-to-r from-transparent via-white/25 to-transparent translate-x-[-200%] group-hover:translate-x-[200%] transition-transform duration-700" />
                  <span className="relative z-10 inline-flex items-center">
                    Get Started <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                  </span>
                </Link>
              </Button>
            </div>

            {/* Mobile Controls */}
            <div className="flex md:hidden items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Toggle theme"
                className="h-9 w-9 rounded-xl"
                onClick={() => {
                  const idx = THEME_OPTIONS.findIndex((t) => t.id === resolvedTheme)
                  const next = THEME_OPTIONS[(idx + 1) % THEME_OPTIONS.length]
                  setTheme(next.id)
                }}
              >
                {isUniverse ? (
                  <Sparkles className="h-4 w-4 text-primary" />
                ) : isDark ? (
                  <Moon className="h-4 w-4 text-primary" />
                ) : (
                  <Sun className="h-4 w-4 text-primary" />
                )}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Toggle menu"
                aria-expanded={mobileMenuOpen}
                className="h-9 w-9 rounded-xl"
                onClick={() => setMobileMenuOpen((v) => !v)}
              >
                {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
              </Button>
            </div>
          </div>

          {/* Mobile Drawer */}
          <AnimatePresence>
            {mobileMenuOpen && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="md:hidden border-t border-border/60 bg-card/95 backdrop-blur-xl overflow-hidden"
              >
                <div className="px-4 py-4 space-y-3">
                  <div className="flex flex-col gap-2">
                    {NAV_LINKS.map((item) => (
                      <button
                        key={item.href}
                        type="button"
                        onClick={() => scrollToSection(item.href)}
                        className="text-left px-3 py-2 rounded-lg text-sm font-medium text-foreground hover:bg-muted/60"
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2 pt-2 border-t border-border/60">
                    {THEME_OPTIONS.map((opt) => {
                      const Icon = opt.icon
                      const active = resolvedTheme === opt.id
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setTheme(opt.id)}
                          className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold border ${
                            active
                              ? "gradient-primary text-primary-foreground border-transparent"
                              : "border-border bg-background/60 text-muted-foreground"
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5" />
                          {opt.label}
                        </button>
                      )
                    })}
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <Button asChild variant="outline" className="rounded-xl">
                      <Link to="/login">Sign In</Link>
                    </Button>
                    <Button asChild className="gradient-primary text-primary-foreground rounded-xl">
                      <Link to="/register">Get Started</Link>
                    </Button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </header>

        {/* Main Content */}
        <main id="main-content" className="relative z-10">
          {/* ==================== HERO SECTION ==================== */}
          <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 pb-16 sm:pt-20 sm:pb-24">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
              {/* Left Copy */}
              <motion.div
                initial={{ opacity: 0, y: 24 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
                className="lg:col-span-6 space-y-6"
              >
                <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full border border-primary/35 bg-primary/10 text-primary text-xs font-semibold">
                  <span className="h-2 w-2 rounded-full bg-primary animate-pulse" />
                  <span>Niyantran 2.0 · AI Workforce Command Center</span>
                </div>

                <h1 className="text-4xl sm:text-5xl lg:text-[3.45rem] font-bold leading-[1.06] tracking-tight text-foreground">
                  Workforce Intelligence,{" "}
                  <span
                    className={`bg-gradient-to-r ${heroHeadlineGradient} bg-clip-text text-transparent`}
                  >
                    Automated.
                  </span>
                </h1>

                <p className="text-base sm:text-lg text-muted-foreground leading-relaxed max-w-xl">
                  Niyantran unifies task orchestration, privacy-first desktop telemetry, smart
                  geofence attendance, and Parikshak AI evaluation into one fast command center
                  built for engineering teams.
                </p>

                <div className="flex flex-wrap items-center gap-3.5 pt-1">
                  <Button
                    asChild
                    size="lg"
                    className="relative overflow-hidden group h-12 px-7 rounded-xl gradient-primary text-primary-foreground font-semibold shadow-glow-primary hover:brightness-105 transition-transform hover:-translate-y-0.5"
                  >
                    <Link to="/login">
                      <span className="absolute inset-0 bg-gradient-to-r from-transparent via-white/25 to-transparent translate-x-[-200%] group-hover:translate-x-[200%] transition-transform duration-700" />
                      <span className="relative z-10 inline-flex items-center">
                        Sign In to Workspace <ArrowRight className="ml-2 h-4 w-4" />
                      </span>
                    </Link>
                  </Button>
                  <Button
                    asChild
                    variant="outline"
                    size="lg"
                    className="h-12 px-6 rounded-xl border-border/80 bg-card/75 backdrop-blur-md font-semibold hover:bg-muted/60"
                  >
                    <Link to="/register">Create New Account</Link>
                  </Button>
                </div>

                {/* Live Animated Metrics Strip */}
                <div className="grid grid-cols-3 gap-4 pt-5 border-t border-border/60 max-w-lg">
                  <div>
                    <p className="text-2xl sm:text-3xl font-bold text-foreground">
                      <AnimatedCounter target={80} suffix="%+" />
                    </p>
                    <p className="text-xs text-muted-foreground font-medium">
                      High-Tier Benchmark
                    </p>
                  </div>
                  <div>
                    <p className="text-2xl sm:text-3xl font-bold text-primary">
                      <AnimatedCounter target={3} suffix=" Tiers" />
                    </p>
                    <p className="text-xs text-muted-foreground font-medium">
                      Color-Coded Reports
                    </p>
                  </div>
                  <div>
                    <p className="text-2xl sm:text-3xl font-bold text-foreground">
                      <AnimatedCounter target={100} suffix="%" />
                    </p>
                    <p className="text-xs text-muted-foreground font-medium">
                      Privacy Guarded
                    </p>
                  </div>
                </div>
              </motion.div>

              {/* Right Interactive Visual Frame */}
              <motion.div
                initial={{ opacity: 0, y: 28, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ duration: 0.6, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
                className="lg:col-span-6 relative"
              >
                <div
                  aria-hidden="true"
                  className="absolute -inset-4 rounded-3xl bg-gradient-to-tr from-primary/20 via-transparent to-secondary/20 blur-2xl opacity-75 pointer-events-none"
                />
                <motion.div
                  whileHover={{ y: -4, rotateX: 1.5, rotateY: -1.5 }}
                  transition={{ type: "spring", stiffness: 220, damping: 20 }}
                  className={`relative rounded-2xl border p-2 sm:p-3 backdrop-blur-xl ${cardSurfaceClass}`}
                >
                  <div className="overflow-hidden rounded-xl border border-white/10">
                    <HeroDashboardVisual isUniverse={isUniverse} />
                  </div>

                  {/* Floating Chip 1 */}
                  <motion.div
                    animate={{ y: [-5, 5, -5] }}
                    transition={{ duration: 4.5, repeat: Infinity, ease: "easeInOut" }}
                    className={`hidden sm:flex items-center gap-2.5 absolute -top-5 -right-3 px-3.5 py-2 rounded-xl border backdrop-blur-xl ${cardSurfaceClass}`}
                  >
                    <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 animate-pulse" />
                    <div className="text-left">
                      <p className="text-[11px] font-bold text-foreground">Parikshak Verified</p>
                      <p className="text-[10px] text-muted-foreground">Repo Preflight Passed</p>
                    </div>
                  </motion.div>

                  {/* Floating Chip 2 */}
                  <motion.div
                    animate={{ y: [5, -5, 5] }}
                    transition={{ duration: 5, repeat: Infinity, ease: "easeInOut" }}
                    className={`hidden sm:flex items-center gap-2.5 absolute -bottom-5 -left-3 px-3.5 py-2 rounded-xl border backdrop-blur-xl ${cardSurfaceClass}`}
                  >
                    <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/15 text-primary">
                      <TrendingUp className="h-4 w-4" />
                    </span>
                    <div className="text-left">
                      <p className="text-[11px] font-bold text-foreground">Green Tier: 91%</p>
                      <p className="text-[10px] text-muted-foreground">Excel &amp; PDF Ready</p>
                    </div>
                  </motion.div>
                </motion.div>
              </motion.div>
            </div>
          </section>

          {/* ==================== LIVE CAPABILITY MARQUEE ==================== */}
          <section
            aria-label="Platform capabilities"
            className="py-4 border-y border-border/60 bg-card/45 backdrop-blur-md overflow-hidden"
          >
            <div className="flex w-max">
              <motion.div
                className="flex items-center gap-5 pr-5"
                animate={{ x: ["0%", "-50%"] }}
                transition={{ duration: 28, repeat: Infinity, ease: "linear" }}
              >
                {[...CAPABILITY_MARQUEE, ...CAPABILITY_MARQUEE].map((item, idx) => (
                  <span
                    key={`${item}-${idx}`}
                    className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border border-border/70 bg-background/70 text-xs font-semibold text-foreground whitespace-nowrap"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                    {item}
                  </span>
                ))}
              </motion.div>
            </div>
          </section>

          {/* ==================== BENTO GRID FEATURES ==================== */}
          <section id="features" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-20">
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.3 }}
              transition={{ duration: 0.45 }}
              className="text-center max-w-2xl mx-auto space-y-3 mb-12"
            >
              <Badge variant="outline" className="border-primary/30 bg-primary/10 text-primary">
                Core Capabilities
              </Badge>
              <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-foreground">
                Everything your team needs in one unified flow
              </h2>
              <p className="text-sm sm:text-base text-muted-foreground">
                Built around real operational clarity — from morning attendance to automated
                executive performance reports.
              </p>
            </motion.div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {BENTO_FEATURES.map((feat, index) => {
                const Icon = feat.icon
                return (
                  <motion.div
                    key={feat.id}
                    initial={{ opacity: 0, y: 24 }}
                    whileInView={{ opacity: 1, y: 0 }}
                    viewport={{ once: true, amount: 0.2 }}
                    transition={{ duration: 0.45, delay: index * 0.08 }}
                    whileHover={{ y: -4 }}
                    className={`${feat.span} group relative rounded-2xl border backdrop-blur-xl p-6 sm:p-7 hover:border-primary/45 transition-all duration-300 overflow-hidden ${cardSurfaceClass}`}
                  >
                    <div className="absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r from-transparent via-primary/70 to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
                    <div className="flex items-start justify-between gap-4 mb-5">
                      <span className="flex h-11 w-11 items-center justify-center rounded-xl gradient-primary text-primary-foreground shadow-sm">
                        <Icon className="h-5 w-5" />
                      </span>
                      <Badge
                        variant="outline"
                        className="text-[11px] font-semibold border-border bg-muted/50 text-foreground"
                      >
                        {feat.metric}
                      </Badge>
                    </div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-primary mb-1.5">
                      {feat.badge}
                    </p>
                    <h3 className="text-xl font-bold text-foreground mb-2">{feat.title}</h3>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      {feat.description}
                    </p>

                    {/* Micro Visual Previews Inside Wide Bento Cards */}
                    {feat.previewType === "telemetry" && (
                      <div className="mt-5 pt-4 border-t border-border/60 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                          <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                          <span>Agent Signal Active · URLs Redacted</span>
                        </div>
                        <div className="flex items-end gap-1 h-5">
                          {[35, 65, 48, 85, 70, 92, 60, 88].map((h, i) => (
                            <span
                              key={i}
                              style={{ height: `${h}%` }}
                              className="w-1.5 rounded-full bg-primary/70 group-hover:bg-primary transition-colors"
                            />
                          ))}
                        </div>
                      </div>
                    )}

                    {feat.previewType === "reports" && (
                      <div className="mt-5 pt-4 border-t border-border/60 flex flex-wrap items-center gap-2 text-[11px] font-bold">
                        <span className="px-2.5 py-1 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                          Green &ge;80%
                        </span>
                        <span className="px-2.5 py-1 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                          Orange 65–79%
                        </span>
                        <span className="px-2.5 py-1 rounded-md bg-[#991b1b] text-white">
                          Dark Red &lt;65%
                        </span>
                        <span className="px-2.5 py-1 rounded-md bg-[#6b21a8] text-white">
                          &gt;8h Purple
                        </span>
                        <span className="px-2.5 py-1 rounded-md bg-[#1d4ed8] text-white">
                          Keys: - Blue
                        </span>
                      </div>
                    )}
                  </motion.div>
                )
              })}
            </div>
          </section>

          {/* ==================== INTERACTIVE ROLE SWITCHER ==================== */}
          <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16">
            <div className={`rounded-3xl border backdrop-blur-xl p-6 sm:p-10 ${cardSurfaceClass}`}>
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 pb-8 border-b border-border/60">
                <div>
                  <p className="text-xs font-bold uppercase tracking-widest text-primary mb-1.5">
                    Role-Tailored Experience
                  </p>
                  <h2 className="text-2xl sm:text-3xl font-bold text-foreground">
                    Designed for every member of your organization
                  </h2>
                </div>

                <div className="inline-flex flex-wrap items-center gap-1.5 p-1.5 rounded-2xl border border-border bg-muted/50">
                  {ROLE_TABS.map((tab) => {
                    const Icon = tab.icon
                    const isActive = activeRole === tab.id
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setActiveRole(tab.id)}
                        className={`relative inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                          isActive
                            ? "text-primary-foreground"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {isActive && (
                          <motion.span
                            layoutId="landingRolePill"
                            transition={{ type: "spring", stiffness: 360, damping: 28 }}
                            className="absolute inset-0 rounded-xl gradient-primary shadow-sm"
                          />
                        )}
                        <Icon className="relative z-10 h-4 w-4" />
                        <span className="relative z-10">{tab.label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="pt-8">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={currentRole.id}
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -12 }}
                    transition={{ duration: 0.25 }}
                    className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center"
                  >
                    <div className="lg:col-span-7 space-y-4">
                      <h3 className="text-xl sm:text-2xl font-bold text-foreground">
                        {currentRole.headline}
                      </h3>
                      <p className="text-sm sm:text-base text-muted-foreground leading-relaxed">
                        {currentRole.summary}
                      </p>
                      <div className="pt-2">
                        <Button
                          asChild
                          className="gradient-primary text-primary-foreground rounded-xl font-semibold shadow-glow-primary"
                        >
                          <Link to={currentRole.ctaTo}>
                            {currentRole.ctaLabel} <ArrowRight className="ml-2 h-4 w-4" />
                          </Link>
                        </Button>
                      </div>
                    </div>

                    <div className="lg:col-span-5 space-y-3">
                      {currentRole.highlights.map((item) => (
                        <div
                          key={item}
                          className="flex items-start gap-3 p-3.5 rounded-xl border border-border/70 bg-background/60"
                        >
                          <CheckCircle2 className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                          <span className="text-sm text-foreground font-medium">{item}</span>
                        </div>
                      ))}
                    </div>
                  </motion.div>
                </AnimatePresence>
              </div>
            </div>
          </section>

          {/* ==================== PRODUCT VISUAL SHOWCASE ==================== */}
          <section id="showcase" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-20 space-y-16 sm:space-y-24">
            {/* Showcase 1: Desktop Agent & Geofence Attendance */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
              <motion.div
                initial={{ opacity: 0, x: -24 }}
                whileInView={{ opacity: 1, x: 0 }}
                viewport={{ once: true, amount: 0.25 }}
                transition={{ duration: 0.5 }}
                className="lg:col-span-6 order-2 lg:order-1"
              >
                <div className={`rounded-2xl border p-2.5 backdrop-blur-xl overflow-hidden group ${cardSurfaceClass}`}>
                  <div className="overflow-hidden rounded-xl transition-transform duration-500 group-hover:scale-[1.02]">
                    <AgentAttendanceVisual isUniverse={isUniverse} />
                  </div>
                </div>
              </motion.div>

              <motion.div
                initial={{ opacity: 0, x: 24 }}
                whileInView={{ opacity: 1, x: 0 }}
                viewport={{ once: true, amount: 0.25 }}
                transition={{ duration: 0.5 }}
                className="lg:col-span-6 order-1 lg:order-2 space-y-5"
              >
                <Badge variant="outline" className="border-primary/35 bg-primary/10 text-primary">
                  Desktop Agent &amp; Attendance
                </Badge>
                <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-foreground">
                  Smart Attendance without false blockers
                </h2>
                <p className="text-muted-foreground text-base leading-relaxed">
                  Whether your team works from the office floor or remotely without hardware GPS,
                  Niyantran verifies presence intelligently via 3-tier geofence &amp; office network
                  attestation while keeping telemetry strictly privacy-enforced.
                </p>
                <ul className="space-y-2.5 text-sm text-foreground">
                  <li className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                    Auto-reconnects and updates seamlessly from your dashboard
                  </li>
                  <li className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                    Accurate active hours, idle deduplication, and AI-engaged work credit
                  </li>
                  <li className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                    Real-time salary hours calculation with 8h regular + 1.5x OT split
                  </li>
                </ul>
              </motion.div>
            </div>

            {/* Showcase 2: Parikshak AI & Consolidated Reports */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
              <motion.div
                initial={{ opacity: 0, x: -24 }}
                whileInView={{ opacity: 1, x: 0 }}
                viewport={{ once: true, amount: 0.25 }}
                transition={{ duration: 0.5 }}
                className="lg:col-span-6 space-y-5"
              >
                <Badge variant="outline" className="border-secondary/40 bg-secondary/10 text-secondary">
                  Parikshak AI &amp; Performance Matrix
                </Badge>
                <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-foreground">
                  Instant AI submission checks &amp; executive-grade reports
                </h2>
                <p className="text-muted-foreground text-base leading-relaxed">
                  Before any task is submitted, Parikshak verifies GitHub repository access and
                  guides users through remediation. At day&apos;s end, generate consolidated Excel
                  and PDF reports with clear Green, Yellow/Orange, and Dark Red performance tiers.
                </p>
                <ul className="space-y-2.5 text-sm text-foreground">
                  <li className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                    Green (&ge;80%), Moderate (65%–79%), and Low (&lt;65%) visual tier matrix
                  </li>
                  <li className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                    Blue missing-keystroke, Purple &gt;8h, and Dark Red &lt;1h cell highlights
                  </li>
                  <li className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                    Automated 0.0–5.0 qualitative rating grounded in work-log evidence
                  </li>
                </ul>
              </motion.div>

              <motion.div
                initial={{ opacity: 0, x: 24 }}
                whileInView={{ opacity: 1, x: 0 }}
                viewport={{ once: true, amount: 0.25 }}
                transition={{ duration: 0.5 }}
                className="lg:col-span-6"
              >
                <div className={`rounded-2xl border p-2.5 backdrop-blur-xl overflow-hidden group ${cardSurfaceClass}`}>
                  <div className="overflow-hidden rounded-xl transition-transform duration-500 group-hover:scale-[1.02]">
                    <ParikshakReportsVisual isUniverse={isUniverse} />
                  </div>
                </div>
              </motion.div>
            </div>
          </section>

          {/* ==================== 3-STEP WORKFLOW ==================== */}
          <section id="workflow" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-20">
            <div className="text-center max-w-2xl mx-auto space-y-3 mb-12">
              <Badge variant="outline" className="border-primary/30 bg-primary/10 text-primary">
                How It Works
              </Badge>
              <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-foreground">
                From login to verified insights in 3 steps
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {WORKFLOW_STEPS.map((item, idx) => {
                const Icon = item.icon
                const selected = activeStep === idx
                return (
                  <motion.button
                    key={item.step}
                    type="button"
                    onClick={() => setActiveStep(idx)}
                    initial={{ opacity: 0, y: 20 }}
                    whileInView={{ opacity: 1, y: 0 }}
                    viewport={{ once: true, amount: 0.2 }}
                    transition={{ duration: 0.4, delay: idx * 0.1 }}
                    className={`text-left rounded-2xl border p-6 backdrop-blur-xl transition-all duration-300 cursor-pointer flex flex-col justify-between gap-4 ${
                      selected
                        ? "border-primary bg-card shadow-glow-primary -translate-y-1"
                        : `${cardSurfaceClass} hover:border-primary/40`
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between mb-4">
                        <span className="flex h-10 w-10 items-center justify-center rounded-xl gradient-primary text-primary-foreground">
                          <Icon className="h-5 w-5" />
                        </span>
                        <span className="text-2xl font-bold text-primary/45 font-mono">
                          {item.step}
                        </span>
                      </div>
                      <h3 className="text-lg font-bold text-foreground mb-2">{item.title}</h3>
                      <p className="text-sm text-muted-foreground leading-relaxed">
                        {item.description}
                      </p>
                    </div>
                    <div
                      className={`pt-3 border-t text-xs font-medium flex items-start gap-2 ${
                        selected ? "border-primary/30 text-primary" : "border-border/60 text-muted-foreground"
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                      <span>{item.outcome}</span>
                    </div>
                  </motion.button>
                )
              })}
            </div>
          </section>

          {/* ==================== SECURITY & FAQ ==================== */}
          <section id="security" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 pb-14">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {SECURITY_PILLARS.map((sec, idx) => {
                const Icon = sec.icon
                return (
                  <motion.div
                    key={sec.title}
                    initial={{ opacity: 0, y: 16 }}
                    whileInView={{ opacity: 1, y: 0 }}
                    viewport={{ once: true, amount: 0.2 }}
                    transition={{ duration: 0.4, delay: idx * 0.08 }}
                    className={`rounded-2xl border backdrop-blur-xl p-5 flex items-start gap-4 ${cardSurfaceClass}`}
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
                      <Icon className="h-5 w-5" />
                    </span>
                    <div>
                      <h3 className="text-sm font-bold text-foreground mb-1">{sec.title}</h3>
                      <p className="text-xs text-muted-foreground leading-relaxed">{sec.desc}</p>
                    </div>
                  </motion.div>
                )
              })}
            </div>
          </section>

          {/* ==================== FAQ ACCORDION ==================== */}
          <section id="faq" className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
            <div className="text-center space-y-2 mb-8">
              <Badge variant="outline" className="border-primary/30 bg-primary/10 text-primary">
                Quick Answers
              </Badge>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
                Frequently asked questions
              </h2>
            </div>

            <div className="space-y-3">
              {FAQ_ITEMS.map((item, idx) => {
                const isOpen = openFaq === idx
                return (
                  <div
                    key={item.q}
                    className={`rounded-2xl border backdrop-blur-xl overflow-hidden transition-colors ${
                      isOpen ? "border-primary/45 bg-card" : cardSurfaceClass
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? -1 : idx)}
                      aria-expanded={isOpen}
                      className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left cursor-pointer"
                    >
                      <span className="text-sm sm:text-base font-semibold text-foreground">
                        {item.q}
                      </span>
                      <ChevronDown
                        className={`h-4 w-4 text-muted-foreground shrink-0 transition-transform duration-200 ${
                          isOpen ? "rotate-180 text-primary" : ""
                        }`}
                      />
                    </button>
                    <AnimatePresence initial={false}>
                      {isOpen && (
                        <motion.div
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: "auto" }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: 0.22 }}
                          className="overflow-hidden"
                        >
                          <p className="px-5 pb-4 text-sm text-muted-foreground leading-relaxed">
                            {item.a}
                          </p>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                )
              })}
            </div>
          </section>

          {/* ==================== FINAL AUTH GATEWAY ==================== */}
          <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-20">
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.5 }}
              className={`relative overflow-hidden rounded-3xl border border-primary/30 backdrop-blur-xl p-8 sm:p-12 text-center ${cardSurfaceClass}`}
            >
              <div className="h-1 w-full gradient-primary absolute top-0 left-0" />
              <div className="max-w-2xl mx-auto space-y-5">
                <Badge variant="outline" className="border-primary/30 bg-primary/10 text-primary">
                  Ready to Launch
                </Badge>
                <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-foreground">
                  Step into your Niyantran Workspace
                </h2>
                <p className="text-sm sm:text-base text-muted-foreground">
                  Sign in with your organization credentials or create a new account to access
                  tasks, attendance, Parikshak reviews, and team insights.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-3.5 pt-2">
                  <Button
                    asChild
                    size="lg"
                    className="relative overflow-hidden group h-12 px-7 rounded-xl gradient-primary text-primary-foreground font-semibold shadow-glow-primary"
                  >
                    <Link to="/login">
                      <span className="absolute inset-0 bg-gradient-to-r from-transparent via-white/25 to-transparent translate-x-[-200%] group-hover:translate-x-[200%] transition-transform duration-700" />
                      <span className="relative z-10 inline-flex items-center">
                        Sign In Now <ArrowRight className="ml-2 h-4 w-4" />
                      </span>
                    </Link>
                  </Button>
                  <Button asChild variant="outline" size="lg" className="h-12 px-7 rounded-xl font-semibold">
                    <Link to="/register">Create Account</Link>
                  </Button>
                </div>
              </div>
            </motion.div>
          </section>
        </main>

        {/* Production Multi-Column Footer */}
        <footer className="relative z-10 border-t border-border/60 bg-background/70 backdrop-blur-md">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 grid grid-cols-1 md:grid-cols-4 gap-8 text-xs text-muted-foreground">
            <div className="md:col-span-2 space-y-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg gradient-primary text-primary-foreground">
                  <ShieldCheck className="h-4 w-4" />
                </span>
                <span className="text-sm font-bold text-foreground">
                  Niyantran Workflow
                </span>
              </div>
              <p className="max-w-sm leading-relaxed">
                AI-assisted workforce intelligence, geofence attendance, and consolidated team
                reporting engineered by Blackhole Infiverse.
              </p>
              <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold">
                <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                <span>All Workspace Systems Operational</span>
              </div>
            </div>

            <div className="space-y-2.5">
              <p className="text-xs font-bold uppercase tracking-wider text-foreground">
                Platform
              </p>
              <div className="flex flex-col gap-2">
                {NAV_LINKS.map((item) => (
                  <button
                    key={item.href}
                    type="button"
                    onClick={() => scrollToSection(item.href)}
                    className="text-left hover:text-foreground transition-colors cursor-pointer"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2.5">
              <p className="text-xs font-bold uppercase tracking-wider text-foreground">
                Workspace Access
              </p>
              <div className="flex flex-col gap-2">
                <Link to="/login" className="hover:text-foreground transition-colors">
                  Sign In
                </Link>
                <Link to="/register" className="hover:text-foreground transition-colors">
                  Create Account
                </Link>
                <Link to="/forgot-password" className="hover:text-foreground transition-colors">
                  Reset Password
                </Link>
              </div>
            </div>
          </div>
          <div className="border-t border-border/50">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-muted-foreground">
              <span>&copy; {new Date().getFullYear()} Blackhole Infiverse. All rights reserved.</span>
              <span>Theme: {resolvedTheme.charAt(0).toUpperCase() + resolvedTheme.slice(1)}</span>
            </div>
          </div>
        </footer>

        {/* Floating Back-to-Top Button */}
        <AnimatePresence>
          {showBackToTop && (
            <motion.button
              type="button"
              initial={{ opacity: 0, y: 16, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 16, scale: 0.9 }}
              onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
              aria-label="Scroll back to top"
              className="fixed bottom-6 right-6 z-40 h-11 w-11 rounded-full gradient-primary text-primary-foreground shadow-glow-primary flex items-center justify-center hover:scale-105 transition-transform cursor-pointer"
            >
              <ArrowUp className="h-4 w-4" />
            </motion.button>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  )
}
