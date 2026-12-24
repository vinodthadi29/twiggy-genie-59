'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import useSWR from 'swr'
import { Brain, ClipboardList, Compass, LayoutDashboard, Link2, Menu, Moon, Settings2, Sun, UsersRound, UtensilsCrossed, X } from 'lucide-react'
import { CompassPage } from '@/components/compass/compass-page'
import { TasteMemoryPage } from '@/components/compass/taste-memory-page'
import { MarketingHome } from '@/components/marketing-home'
import { AuthForm } from '@/components/auth-form'
import { PasswordRecoveryForm } from '@/components/password-recovery-form'
import { OnboardingForm } from '@/components/onboarding-form'
import { GenieWorkspace } from '@/components/genie-workspace'
import { ProfilePage } from '@/components/account-pages'
import { EvaluationsPage } from '@/components/evaluations/evaluations-dashboard'
import { GroupJoinPage, GroupOrdersPage } from '@/components/group/group-pages'
import { OrderDetailsPage, OrdersPage } from '@/components/orders-pages'
import { ConnectCentre } from '@/components/connect-centre'
import { DiscoveryPage, RestaurantPage } from '@/components/restaurant-pages'
import { TwiggyLogo } from '@/components/twiggy-logo'
import { createClient } from '@/lib/supabase/client'

const navigation = [
  { href: '/genie', label: 'Genie workspace', icon: LayoutDashboard },
  { href: '/compass', label: 'Craving Compass', icon: Compass },
  { href: '/discover', label: 'Discover food', icon: Compass },
  { href: '/taste-memory', label: 'Taste Memory', icon: Brain },
  { href: '/orders', label: 'Orders', icon: ClipboardList },
  { href: '/group', label: 'Group orders', icon: UsersRound },
  { href: '/connect', label: 'Tools & connections', icon: Link2 },
  { href: '/evaluations', label: 'Evaluation runs', icon: UtensilsCrossed },
  { href: '/profile', label: 'Food profile', icon: Settings2 },
]

function ApplicationShell({ route }: { route: string }) {
  const pathname = usePathname()
  const [collapsed, setCollapsed] = useState(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [dark, setDark] = useState(false)
  const { data: user, mutate } = useSWR('twiggy-user', async () => {
    const { data: { user } } = await createClient().auth.getUser()
    return user
  })

  useEffect(() => {
    const supabase = createClient()
    const { data: { subscription } } = supabase.auth.onAuthStateChange(() => { void mutate() })
    return () => subscription.unsubscribe()
  }, [mutate])

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  }, [dark])

  function pageContent() {
    if (route === 'genie') return <GenieWorkspace />
    if (route === 'compass') return <CompassPage />
    if (route === 'taste-memory') return <TasteMemoryPage />
    if (route === 'discover') return <DiscoveryPage />
    if (route.startsWith('restaurants/')) return <RestaurantPage restaurantId={route.slice('restaurants/'.length)} />
    if (route === 'orders') return <OrdersPage />
    if (route.startsWith('orders/')) return <OrderDetailsPage orderId={route.slice('orders/'.length)} />
    if (route.startsWith('group/join/')) return <GroupJoinPage token={route.slice('group/join/'.length)} />
    if (route === 'group' || route.startsWith('group/')) return <GroupOrdersPage groupId={route.startsWith('group/') ? route.slice('group/'.length) : undefined} />
    if (route === 'connect') return <ConnectCentre />
    if (route === 'evaluations') return <EvaluationsPage />
    if (route === 'profile' || route === 'settings') return <ProfilePage />
    return <GenieWorkspace />
  }

  const isActive = (href: string) => href === '/group' ? route === 'group' || route.startsWith('group/') : href === '/orders' ? route === 'orders' || route.startsWith('orders/') : href === '/discover' ? route === 'discover' || route.startsWith('restaurants/') : pathname === href

  return <div className="flex min-h-screen bg-background text-foreground">
    <aside className={`sticky top-0 hidden h-screen shrink-0 flex-col border-r border-border bg-card transition-[width] duration-200 lg:flex ${collapsed ? 'w-[76px]' : 'w-64'}`}>
      <div className={`flex h-[76px] items-center border-b border-border px-4 ${collapsed ? 'justify-center' : 'justify-between'}`}><TwiggyLogo compact={collapsed} />{!collapsed && <button type="button" onClick={() => setCollapsed(true)} aria-label="Collapse sidebar" className="rounded-lg p-2 text-muted-foreground hover:bg-secondary hover:text-foreground"><Menu aria-hidden="true" className="size-4" /></button>}</div>
      <nav aria-label="Workspace" className="flex flex-1 flex-col gap-1 p-3">{navigation.map(({ href, label, icon: Icon }) => <Link key={href} href={href} title={collapsed ? label : undefined} aria-current={isActive(href) ? 'page' : undefined} className={`flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm transition-colors ${collapsed ? 'justify-center' : ''} ${isActive(href) ? 'bg-foreground text-background' : 'text-muted-foreground hover:bg-secondary hover:text-foreground'}`}><Icon aria-hidden="true" className="size-4 shrink-0" />{!collapsed && <span>{label}</span>}</Link>)}</nav>
      <div className="border-t border-border p-3">{user ? <Link href="/profile" title={collapsed ? 'Your profile' : undefined} className={`flex items-center gap-3 rounded-xl px-3 py-3 hover:bg-secondary ${collapsed ? 'justify-center' : ''}`}><span className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary text-xs font-semibold">{(user.user_metadata?.display_name || user.email || 'T').slice(0, 1).toUpperCase()}</span>{!collapsed && <span className="min-w-0"><span className="block truncate text-xs font-semibold">{user.user_metadata?.display_name || 'Your profile'}</span><span className="block truncate text-[10px] text-muted-foreground">{user.email}</span></span>}</Link> : !collapsed && <Link href="/login" className="block rounded-xl bg-secondary px-3 py-3 text-xs font-medium">Sign in to keep your preferences</Link>}</div>
    </aside>

    <div className="min-w-0 flex-1">
      <header className="sticky top-0 z-30 flex h-[68px] items-center justify-between border-b border-border bg-background/90 px-4 backdrop-blur-md sm:px-6 lg:hidden"><div className="flex items-center gap-3"><button type="button" onClick={() => setMobileNavOpen((value) => !value)} aria-label={mobileNavOpen ? 'Close navigation' : 'Open navigation'} aria-expanded={mobileNavOpen} className="rounded-lg p-2 hover:bg-secondary">{mobileNavOpen ? <X aria-hidden="true" className="size-5" /> : <Menu aria-hidden="true" className="size-5" />}</button><TwiggyLogo compact /></div><span className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Food, with feeling</span></header>
      {mobileNavOpen && <nav aria-label="Mobile workspace" className="fixed inset-x-0 top-[68px] z-40 grid gap-1 border-b border-border bg-background p-3 shadow-[var(--shadow-soft)] lg:hidden">{navigation.map(({ href, label, icon: Icon }) => <Link key={href} onClick={() => setMobileNavOpen(false)} href={href} aria-current={isActive(href) ? 'page' : undefined} className={`flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm ${isActive(href) ? 'bg-foreground text-background' : 'hover:bg-secondary'}`}><Icon aria-hidden="true" className="size-4" />{label}</Link>)}</nav>}
      <header className="hidden h-[76px] items-center justify-between border-b border-border px-6 lg:flex"><div><p className="font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground">Your food, your terms</p><p className="mt-1 text-sm font-semibold">{navigation.find((item) => isActive(item.href))?.label || 'Twiggy Genie'}</p></div><div className="flex items-center gap-3"><Link href="/onboarding" className="rounded-full border border-border px-3.5 py-2 text-xs font-medium hover:bg-secondary">Food preferences</Link><button type="button" onClick={() => setDark((value) => !value)} aria-label={`Switch to ${dark ? 'light' : 'dark'} mode`} className="rounded-full border border-border p-2.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground">{dark ? <Sun aria-hidden="true" className="size-4" /> : <Moon aria-hidden="true" className="size-4" />}</button></div></header>
      <main className="min-h-[calc(100vh-68px)] lg:min-h-[calc(100vh-76px)]">{pageContent()}</main>
    </div>
  </div>
}

export function TwiggyApp({ route }: { route: string }) {
  if (!route) return <MarketingHome />
  if (route === 'login') return <AuthForm mode="login" />
  if (route === 'signup') return <AuthForm mode="signup" />
  if (route === 'forgot-password') return <PasswordRecoveryForm mode="request" />
  if (route === 'reset-password') return <PasswordRecoveryForm mode="reset" />
  if (route === 'onboarding') return <OnboardingForm />
  return <ApplicationShell route={route} />
}
