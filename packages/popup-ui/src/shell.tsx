import React from "react";
import {
  ArrowUpRight,
  PanelLeftClose,
  PanelLeftOpen,
  Clock3,
  Gamepad2,
  Eye,
  Gift,
  BookOpen,
  MessageSquare,
  MessagesSquare,
  SlidersHorizontal,
  ListChecks,
  Package,
  UsersRound,
  Settings as SettingsIcon,
  Sparkles,
  Trophy,
} from "lucide-react";
import type { Platform, WatchSourceId } from "@moonly-farm/shared/models";
import type { AutomationPresentation } from "./automationStatus";
import { PLATFORMS } from "./constants";
import { useT } from "./context";
import { type PopupHostCapabilities, useHostCapabilities } from "./hostCapabilities";
import { statusColor } from "./automation";
import { MoonlyFarmMark } from "./mark";
import { cn } from "./primitives";
import { Tabs } from "@base-ui/react/tabs";
import { Tip } from "./tooltip";

// The workspace's destinations. Platform is a separate axis: the rail's platform
// switch applies to every view, so "which platform" and "which view" can never
// be confused for one another the way the old settingsOpen/activityOpen booleans
// were confused with the drops list.
export type PopupView =
  | "queue"
  | "completed"
  | "games"
  | "watchlist"
  | "nopixel"
  | "fortnite"
  | "activity"
  | "settings"
  // Moonly Stream · Chat IA
  | "chat"
  | "chatMessages"
  | "chatSettings"
  // Moonly Stream · Multicuentas
  | "accounts";

export const POPUP_VIEWS: PopupView[] = [
  "queue",
  "completed",
  "games",
  "watchlist",
  "nopixel",
  "fortnite",
  "activity",
  "settings",
  "chat",
  "chatMessages",
  "chatSettings",
  "accounts",
];

interface NavItem {
  view: PopupView;
  labelKey: string;
  // Etiqueta literal (las vistas del Chat IA no están en los catálogos de idiomas).
  label?: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  // Views that only exist on one platform. Extensions are Twitch-only, so the
  // rail hides the entry rather than showing a destination that would be empty.
  platform?: Platform;
}

const DROPS_ITEMS: NavItem[] = [
  { view: "queue", labelKey: "navQueue", icon: ListChecks },
  { view: "completed", labelKey: "navCompleted", icon: Trophy },
  { view: "games", labelKey: "navGames", icon: Gamepad2 },
];

const COMBINED_DROPS_ITEMS: NavItem[] = [
  { view: "queue", labelKey: "navGroupDrops", icon: ListChecks },
];

// Each Twitch extension provider is its own destination: they share nothing
// but the API they are farmed through, and a shared list could only afford a
// name and a badge each. They have a group of their own; the other watch
// sources follow in another. Each group lists its entries in the user's watch
// order.
const EXTENSION_ITEMS: NavItem[] = [
  { view: "nopixel", labelKey: "navNoPixel", icon: Gift, platform: "twitch" },
  { view: "fortnite", labelKey: "navFortnite", icon: Sparkles, platform: "twitch" },
];
// Moonly Stream · Chat IA: el bot que escucha el live de Kick y comenta.
const CHAT_ITEMS: NavItem[] = [
  { view: "chat", labelKey: "", label: "Inicio", icon: MessageSquare },
  { view: "chatMessages", labelKey: "", label: "Mensajes", icon: MessagesSquare },
  { view: "chatSettings", labelKey: "", label: "Ajustes del bot", icon: SlidersHorizontal },
];
const OTHER_ITEMS: NavItem[] = [{ view: "watchlist", labelKey: "navWatchlist", icon: Eye }];
const SOURCE_ITEMS: NavItem[] = [...EXTENSION_ITEMS, ...OTHER_ITEMS];

// The view that shows each watch source. Drops is the whole Drops group, so its
// live mark goes on the Queue.
export const WATCH_SOURCE_VIEWS: Record<WatchSourceId, PopupView> = {
  drops: "queue",
  nopixel: "nopixel",
  fortnite: "fortnite",
  // Watch streaks are rows of the watchlist, so they share its view.
  watch_streaks: "watchlist",
  watchlist: "watchlist",
};

// How the rail shows its labels. The popup's rail follows its frame's width
// ("auto": a container query collapses it to icons below ~560px); a window
// frame's sidebar is expanded or collapsed by the user. Each class is a full
// literal so Tailwind's scanner sees it.
type RailMode = "auto" | "expanded" | "collapsed";
const RailModeContext = React.createContext<RailMode>("auto");
const RAIL_INLINE: Record<RailMode, string> = {
  auto: "@[560px]:inline hidden",
  expanded: "inline",
  collapsed: "hidden",
};
const RAIL_BLOCK: Record<RailMode, string> = {
  auto: "@[560px]:block hidden",
  expanded: "block",
  collapsed: "hidden",
};
const RAIL_FLEX: Record<RailMode, string> = {
  auto: "@[560px]:flex hidden",
  expanded: "flex",
  collapsed: "hidden",
};

/** A window frame's sidebar state: collapsed to icons or showing labels, and
 * the toggle between them. Without it the rail is the popup's. */
export interface RailSidebar {
  collapsed: boolean;
  onToggleCollapsed(): void;
}

const FOOTER_ITEMS: NavItem[] = [
  { view: "activity", labelKey: "navActivity", icon: Clock3 },
  { view: "settings", labelKey: "navSettings", icon: SettingsIcon },
];
// Moonly Stream: Multicuentas, a la derecha de Ajustes cuando el anfitrión lo ofrece.
const ACCOUNTS_ITEM: NavItem = {
  view: "accounts",
  labelKey: "navAccounts",
  label: "Multicuentas",
  icon: UsersRound,
};

/** A destination a host adds to the rail, after Activity and Settings: the
 * CLI app's Accounts, for one. The host renders it inside the frame, so it can
 * read the frame's translator and capabilities. */
export interface PopupHostView {
  id: string;
  labelKey: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  render(): React.ReactNode;
}

/** The view a host can show: one of a capability it lacks falls back to the
 * Queue, so no stored or requested view lands on a hidden destination. */
export function viewForHost(
  view: PopupView,
  capabilities: Readonly<PopupHostCapabilities>,
): PopupView {
  return !capabilities.twitchExtensions && EXTENSION_ITEMS.some((item) => item.view === view)
    ? "queue"
    : view;
}

export function viewForPlatform(view: PopupView, platform: Platform): PopupView {
  const item = [...DROPS_ITEMS, ...SOURCE_ITEMS, ...FOOTER_ITEMS].find(
    (entry) => entry.view === view,
  );
  return item?.platform && item.platform !== platform ? "queue" : view;
}

/** The workspace rail: brand, platform switch, then one nav entry per view.
 *
 * At the popup's full width the entries carry their labels; the container query
 * below ~560px (the site's demo frame on a phone) collapses the rail to icons,
 * so the same tree serves both without a second layout.
 *
 * As a window frame's sidebar (`sidebar`), the platform switch lives in the
 * window's header instead, and the user collapses the rail to icons or
 * expands it to labels with the toggle at its foot. */
export function WorkspaceRail({
  view,
  platform,
  counts,
  sourceOrder,
  liveSource,
  presentation,
  version,
  onViewChange,
  onPlatformChange,
  onOpenInventory,
  onOpenJournal,
  onOpenChangelog,
  hostViews = [],
  hostView,
  onHostViewChange,
  combineDropViews = false,
  showExtensions = true,
  showAccounts = false,
  sidebar,
}: {
  view: PopupView;
  platform: Platform;
  // The platform's watch-source priority, which orders the non-drops sources,
  // and the source being watched right now, which the rail marks.
  sourceOrder: readonly WatchSourceId[];
  liveSource?: WatchSourceId;
  counts: Partial<Record<PopupView, number>>;
  presentation: Record<Platform, AutomationPresentation>;
  version: string;
  onViewChange(view: PopupView): void;
  onPlatformChange(platform: Platform): void;
  onOpenInventory(): void;
  // Moonly Stream: abre la Bitácora del Chat IA en una pestaña.
  onOpenJournal?(): void;
  // The release notes for this version, where the host can link to them.
  onOpenChangelog?(): void;
  // The host's own destinations, and the one open, if any. While one is open
  // no built-in entry reads as current.
  hostViews?: readonly PopupHostView[];
  hostView?: string;
  onHostViewChange?(id: string): void;
  // Completed and Games are part of the Queue view (a window frame's combined
  // drops page), so the rail lists Queue alone in its drops group.
  combineDropViews?: boolean;
  // Moonly Stream: el grupo Extensiones (Fortnite, NoPixel) solo aparece si hay alguna activa.
  showExtensions?: boolean;
  // Moonly Stream: muestra el botón de Multicuentas en la fila inferior.
  showAccounts?: boolean;
  // Set in a window frame: the rail is its collapsible sidebar.
  sidebar?: RailSidebar;
}): React.ReactElement {
  const t = useT();
  const hostCapabilities = useHostCapabilities();
  const mode: RailMode = sidebar ? (sidebar.collapsed ? "collapsed" : "expanded") : "auto";
  const currentView = hostView ? undefined : view;
  const liveView = liveSource ? WATCH_SOURCE_VIEWS[liveSource] : undefined;
  const inWatchOrder = (items: NavItem[]): NavItem[] =>
    sourceOrder
      // Watch streaks share the watchlist's view; the rail follows the watchlist.
      .filter((source) => source !== "watch_streaks")
      .map((source) => items.find((item) => item.view === WATCH_SOURCE_VIEWS[source]))
      .filter((item): item is NavItem => Boolean(item));
  return (
    <RailModeContext.Provider value={mode}>
      <nav
        id={sidebar ? "window-sidebar" : undefined}
        aria-label={t("navWorkspace")}
        data-tour="rail"
        {...(sidebar ? { "data-sidebar": mode } : {})}
        className={cn(
          "rail flex shrink-0 flex-col gap-3 px-2 text-zinc-400",
          sidebar && "border-e border-[var(--rail-edge)]",
          // Moonly Stream: en el popup la barra es un panel de cristal con esquinas curvas.
          mode === "auto"
            && "@[560px]:w-[188px] w-[56px] rounded-[18px] border border-white/[0.08] py-3 shadow-[inset_0_1px_0_rgb(255_255_255/0.08)]",
          // The sidebar's brand row is as tall as the window's header beside it.
          mode === "expanded" && "nice-scroll w-[220px] overflow-y-auto pb-3",
          mode === "collapsed" && "nice-scroll w-[60px] overflow-y-auto pb-3",
        )}
      >
        <div
          className={cn(
            "flex items-center gap-2 px-1",
            sidebar ? "-mx-2 h-[58px] shrink-0 border-b border-[var(--rail-edge)] px-3" : "pt-0.5",
            mode === "collapsed" && "justify-center px-0",
          )}
        >
          <MoonlyFarmMark size={26} className="shrink-0" />
          <span
            className={cn(
              "font-display truncate text-[15px] font-bold tracking-[-0.02em] text-white",
              RAIL_INLINE[mode],
            )}
          >
            Moonly Stream
          </span>
        </div>

        {sidebar ? null : (
          <PlatformRail active={platform} presentation={presentation} onChange={onPlatformChange} />
        )}

        <NavGroup
          // Moonly Stream: un solo grupo "Farm" con los drops y la lista de visualización.
          title="Farm"
          items={[
            ...(combineDropViews ? COMBINED_DROPS_ITEMS : DROPS_ITEMS),
            ...inWatchOrder(OTHER_ITEMS),
          ]}
          view={currentView}
          platform={platform}
          counts={counts}
          liveView={liveView}
          onViewChange={onViewChange}
        />
        <NavGroup
          labelKey="navExtensions"
          tourId="rail-extensions"
          items={
            hostCapabilities.twitchExtensions && showExtensions ? inWatchOrder(EXTENSION_ITEMS) : []
          }
          view={currentView}
          platform={platform}
          counts={counts}
          liveView={liveView}
          onViewChange={onViewChange}
        />
        <div
          aria-hidden
          className="mx-2 h-px bg-gradient-to-r from-transparent via-pink-400/25 to-transparent"
        />
        <NavGroup
          title="Chat IA"
          items={CHAT_ITEMS}
          view={currentView}
          platform={platform}
          counts={counts}
          onViewChange={onViewChange}
        >
          {onOpenJournal ? (
            <RailLink label="Bitácora" icon={BookOpen} linkId="journal" onClick={onOpenJournal} />
          ) : null}
        </NavGroup>

        <div className="flex-1" />

        {/* Moonly Stream: inventario, actividad y ajustes en una fila de cristal. */}
        <RailModeContext.Provider value={mode === "expanded" ? "expanded" : "collapsed"}>
          <div
            data-rail-footer
            className={cn(
              "rail-glass gap-0.5 rounded-xl p-1",
              // En fila, cada botón ocupa una columna igual (inventario, actividad,
              // ajustes y, si está, Multicuentas).
              mode === "expanded"
                ? "flex flex-col"
                : cn(
                    "flex flex-col @[560px]:grid",
                    showAccounts ? "@[560px]:grid-cols-4" : "@[560px]:grid-cols-3",
                  ),
            )}
          >
            {/* The platform's own inventory page: a way out of the popup rather than
              a destination in it, so it carries an external-link mark. */}
            <RailLink label={t("openInventory")} icon={Package} onClick={onOpenInventory} />
            <NavGroup
              row={mode !== "expanded"}
              items={showAccounts ? [...FOOTER_ITEMS, ACCOUNTS_ITEM] : FOOTER_ITEMS}
              view={currentView}
              platform={platform}
              counts={counts}
              onViewChange={onViewChange}
            />
          </div>
        </RailModeContext.Provider>
        {hostViews.length > 0 ? (
          <div data-rail-group="host" className="flex flex-col gap-0.5">
            {hostViews.map((entry) => (
              <NavButton
                key={entry.id}
                label={t(entry.labelKey)}
                icon={entry.icon}
                selected={hostView === entry.id}
                attributes={{ "data-host-view": entry.id }}
                onClick={() => onHostViewChange?.(entry.id)}
              />
            ))}
          </div>
        ) : null}
        {onOpenChangelog ? (
          <button
            type="button"
            data-rail-link="changelog"
            onClick={onOpenChangelog}
            className={cn(
              "rail-selected items-center gap-1.5 rounded-lg px-2 py-1.5 text-start text-[11px] font-semibold text-zinc-100 outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-white/40",
              RAIL_FLEX[mode],
            )}
          >
            <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-white" />
            {t("railWhatsNew")}
            <span className="ms-auto font-mono text-[10px] font-medium text-zinc-400">
              v{version}
            </span>
          </button>
        ) : (
          <div
            className={cn(
              "px-2 font-mono text-[10px] leading-tight text-zinc-500",
              RAIL_BLOCK[mode],
            )}
          >
            v{version}
          </div>
        )}
        {sidebar ? <SidebarToggle sidebar={sidebar} /> : null}
      </nav>
    </RailModeContext.Provider>
  );
}

function SidebarToggle({ sidebar }: { sidebar: RailSidebar }): React.ReactElement {
  const t = useT();
  const label = t(sidebar.collapsed ? "navSidebarExpand" : "navSidebarCollapse");
  const Icon = sidebar.collapsed ? PanelLeftOpen : PanelLeftClose;
  const button = (
    <button
      type="button"
      data-sidebar-toggle
      aria-label={label}
      aria-expanded={!sidebar.collapsed}
      aria-controls="window-sidebar"
      onClick={sidebar.onToggleCollapsed}
      className={cn(
        "flex w-full items-center gap-2 rounded-lg border-t border-[var(--rail-edge)] px-2 pt-2.5 pb-1 text-start text-[12px] font-medium text-zinc-500 outline-none transition-colors hover:text-zinc-100 focus-visible:ring-2 focus-visible:ring-white/40",
        sidebar.collapsed && "justify-center",
      )}
    >
      <Icon size={15} className="shrink-0 rtl:-scale-x-100" />
      {sidebar.collapsed ? null : <span className="truncate">{label}</span>}
    </button>
  );
  return sidebar.collapsed ? <Tip label={label}>{button}</Tip> : button;
}

function RailLink({
  label,
  icon: Icon,
  linkId = "inventory",
  onClick,
}: {
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  linkId?: string;
  onClick(): void;
}): React.ReactElement {
  const mode = React.useContext(RailModeContext);
  const button = (
    <button
      type="button"
      aria-label={label}
      data-rail-link={linkId}
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2 rounded-xl border border-transparent px-2.5 py-[7px] text-start text-[12px] font-medium text-pink-100/55 outline-none transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] hover:bg-white/[0.06] hover:text-white focus-visible:ring-2 focus-visible:ring-pink-400/60",
        mode === "collapsed" && "justify-center",
      )}
    >
      <Icon size={14} className="shrink-0" />
      <span className={cn("truncate", RAIL_INLINE[mode])}>{label}</span>
      <ArrowUpRight size={12} className={cn("ms-auto shrink-0 text-zinc-600", RAIL_BLOCK[mode])} />
    </button>
  );
  return mode === "collapsed" ? <Tip label={label}>{button}</Tip> : button;
}

function NavGroup({
  labelKey,
  title,
  children,
  tourId,
  items,
  view,
  platform,
  counts,
  liveView,
  onViewChange,
  row = false,
}: {
  row?: boolean;
  labelKey?: string;
  // Encabezado literal (Chat IA) y entradas extra al final del grupo.
  title?: string;
  children?: React.ReactNode;
  // The onboarding tour's anchor for the group.
  tourId?: string;
  liveView?: PopupView;
  items: NavItem[];
  view: PopupView | undefined;
  platform: Platform;
  counts: Partial<Record<PopupView, number>>;
  onViewChange(view: PopupView): void;
}): React.ReactElement | null {
  const t = useT();
  const mode = React.useContext(RailModeContext);
  const visible = items.filter((item) => !item.platform || item.platform === platform);
  // A group with nothing on this platform (Extensions on Kick) is left out
  // whole, heading included.
  if (visible.length === 0) return null;
  return (
    <div
      data-rail-group={labelKey || title}
      data-tour={tourId}
      className={cn("flex gap-0.5", row ? "@[560px]:contents flex-1 flex-col" : "flex-col")}
    >
      {labelKey || title ? (
        <div
          className={cn(
            "px-2 pb-1 text-[9.5px] font-semibold tracking-[0.12em] text-pink-200/45 uppercase",
            RAIL_BLOCK[mode],
          )}
        >
          {title ?? t(labelKey!)}
        </div>
      ) : null}
      {visible.map((item) => (
        <NavButton
          key={item.view}
          label={item.label ?? t(item.labelKey)}
          icon={item.icon}
          selected={view === item.view}
          live={liveView === item.view}
          count={counts[item.view]}
          attributes={{ "data-view": item.view }}
          onClick={() => onViewChange(item.view)}
        />
      ))}
      {children}
    </div>
  );
}

function NavButton({
  label,
  icon: Icon,
  selected,
  live = false,
  count,
  attributes,
  onClick,
}: {
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  selected: boolean;
  live?: boolean;
  count?: number;
  attributes: Record<`data-${string}`, string>;
  onClick(): void;
}): React.ReactElement {
  const t = useT();
  const mode = React.useContext(RailModeContext);
  const collapsed = mode === "collapsed";
  const button = (
    <button
      type="button"
      aria-label={label}
      aria-current={selected ? "page" : undefined}
      {...attributes}
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2 rounded-xl border px-2.5 py-[7px] text-start text-[12px] font-medium outline-none transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-pink-400/60",
        selected
          ? "rail-selected border-transparent text-white"
          : "border-transparent text-pink-100/55 hover:bg-white/[0.06] hover:text-white",
        collapsed && "justify-center",
      )}
    >
      <span className="relative shrink-0">
        <Icon size={14} />
        {live ? (
          <Tip label={t("navWatchingNow")}>
            <span
              data-rail-live
              role="img"
              aria-label={t("navWatchingNow")}
              className="absolute -end-1 -top-1 h-1.5 w-1.5 rounded-full bg-white ring-2 ring-[var(--rail-bg)]"
            />
          </Tip>
        ) : null}
        {/* Collapsed to an icon, the count rides on it as a badge. */}
        {collapsed && count ? (
          <span
            aria-hidden
            data-rail-count-badge
            className="tabular absolute -bottom-1.5 -end-2.5 min-w-[15px] rounded-full bg-zinc-700 px-1 text-center font-mono text-[9px] leading-[13px] font-semibold text-zinc-100 ring-2 ring-[var(--rail-bg)]"
          >
            {count}
          </span>
        ) : null}
      </span>
      <span className={cn("truncate", RAIL_INLINE[mode])}>{label}</span>
      {count === undefined ? null : (
        <span
          className={cn(
            "ms-auto font-mono text-[10.5px] tabular",
            RAIL_INLINE[mode],
            selected ? "text-pink-100/80" : "text-pink-200/35",
          )}
        >
          {count}
        </span>
      )}
    </button>
  );
  return collapsed ? <Tip label={label}>{button}</Tip> : button;
}

/** The platform switch: Twitch and Kick side by side, each with its status dot.
 *
 * Turning a platform on or off is the strip's switch, beside what that
 * platform is doing; here a platform is only picked. The dot still says how
 * the other platform is getting on without switching to it. */
function PlatformRail({
  active,
  presentation,
  onChange,
}: {
  active: Platform;
  presentation: Record<Platform, AutomationPresentation>;
  onChange(platform: Platform): void;
}): React.ReactElement {
  const t = useT();
  const platformIds = Object.keys(PLATFORMS) as Platform[];
  return (
    // Base UI Tabs: arrow keys move between the platforms and select as they
    // go, Home/End jump to the ends, and only the selected tab is a tab stop.
    <Tabs.Root value={active} onValueChange={(value) => onChange(value as Platform)}>
      <Tabs.List
        data-tour="platform-switch"
        activateOnFocus
        aria-label={t("navPlatform")}
        className="rail-glass @[560px]:grid-cols-2 grid grid-cols-1 gap-0.5 rounded-xl p-1"
      >
        {platformIds.map((id) => {
          const details = PLATFORMS[id];
          const status = presentation[id];
          const indicatorColor = statusColor(status, details.color);
          return (
            <Tabs.Tab
              key={id}
              value={id}
              aria-label={details.label}
              data-platform-status={id}
              data-state={status.state}
              className="flex min-w-0 items-center justify-center gap-1.5 rounded-[9px] border border-transparent px-1.5 py-1 text-[12px] font-semibold text-pink-100/50 outline-none transition-colors hover:text-white focus-visible:ring-2 focus-visible:ring-pink-400/60 data-[active]:rail-selected data-[active]:text-white"
            >
              <span
                aria-hidden
                className="h-[7px] w-[7px] shrink-0 rounded-full"
                style={{
                  backgroundColor: indicatorColor ?? details.color,
                  opacity: indicatorColor ? 1 : 0.35,
                }}
              />
              <span className="@[560px]:inline hidden truncate">{details.label}</span>
            </Tabs.Tab>
          );
        })}
      </Tabs.List>
    </Tabs.Root>
  );
}
