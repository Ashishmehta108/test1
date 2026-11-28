import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BrandMark } from "@/components/BrandMark";
import { getGameState } from "@/components/game/state";
import { LiveCelebrations } from "@/components/live/LiveCelebrations";
import { getLiveState } from "@/components/live/data";
import { MobileNav } from "@/components/MobileNav";
import { Nav } from "@/components/Nav";
import { SideToggle } from "@/components/SideToggle";
import { PlaneIcon } from "@/components/ShellIcons";
import { TrackButton, TrackEmailModal } from "@/components/TrackEmail";
import { UserMenu } from "@/components/UserMenu";
import { requireUser } from "@/lib/auth";
import { THEME_COOKIE, themeFrom } from "@/lib/theme";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  if (!user.onboardedAt) redirect("/onboarding");
  // The viewer's points and level: one small query, shared with the page through cache().
  const [jar, game, live] = await Promise.all([cookies(), getGameState(user.id), getLiveState(user.id)]);
  const theme = themeFrom(jar.get(THEME_COOKIE)?.value);
  const closed = jar.get("ot_side")?.value === "closed";
  return (
    <div className="shell" data-side={closed ? "closed" : "open"}>
      <MobileNav>
        <UserMenu name={user.name} email={user.email} admin={user.role === "admin"} theme={theme} level={game.level} />
      </MobileNav>
      <aside className="side" id="mobile-menu">
        <div className="side-top">
          <Link href="/" className="brand" aria-label="Open Tracker, home">
            <BrandMark />
            <span className="brand-name">opentracker</span>
          </Link>
          <SideToggle closed={closed} />
          <button type="button" className="side-close" data-drawer-close aria-label="Close menu">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <Nav admin={user.role === "admin"} />
        <TrackButton className="a-btn side-track">
          <PlaneIcon />
          <span className="side-track-label">Track an email</span>
        </TrackButton>
        <div className="side-foot">
          <UserMenu name={user.name} email={user.email} admin={user.role === "admin"} theme={theme} level={game.level} />
        </div>
      </aside>
      <main className="main">{children}</main>
      <TrackEmailModal />
      <LiveCelebrations userId={user.id} total={game.total} level={game.level} facts={game.facts} times={game.times} live={live} />
    </div>
  );
}
