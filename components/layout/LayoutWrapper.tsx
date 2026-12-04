'use client'

import { usePathname } from 'next/navigation'
import { Header } from './Header'
import { Footer } from './Footer'

export function LayoutWrapper({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  // Admin dashboard and partner portal bring their own sidebar layout.
  const isAppRoute = pathname?.startsWith('/admin') || pathname?.startsWith('/portal')

  if (isAppRoute) {
    // App routes: no header/footer, full height
    return <div className="min-h-screen">{children}</div>
  }

  // Regular routes: with header and footer
  return (
    <div className="flex flex-col min-h-screen">
      <Header />
      <main className="flex-grow">{children}</main>
      <Footer />
    </div>
  )
}
