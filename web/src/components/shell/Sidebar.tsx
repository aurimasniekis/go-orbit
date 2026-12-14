import * as React from "react";
import { Link } from "@tanstack/react-router";
import type { LucideIcon } from "lucide-react";
import {
  FolderPlus,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Zap,
} from "lucide-react";
import { Logo } from "@/components/brand/Logo";
import { IconButton } from "@/components/ui/button";
import { KbdCombo } from "@/components/ui/kbd";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { openComposer } from "@/features/composer/composer-store";
import { openNewFolder } from "@/features/views/folder-dialogs";
import { openNewView } from "@/features/views/new-view";
import { SidebarViews } from "@/features/views/SidebarViews";
import { useViews } from "@/features/views/useViews";
import { useConnection } from "@/lib/connection";
import { resolveIcon } from "@/lib/icons";
import { SyncStatus } from "@/lib/offline/SyncStatus";
import { useSession } from "@/lib/session";
import { toggleSidebar } from "@/lib/ui-store";
import { cn } from "@/lib/utils";
import { automationsNav, systemNav, visible } from "./nav";
import { ConnectionDot, UserMenu } from "./UserMenu";

/**
 * Sidebar (desktop, DESIGN.md "Layout"): logo, Quick capture, Smart views with
 * counts, custom Views, Automations, System, then connection status and the
 * user menu. `collapsed` renders the 60 px icon rail.
 */
export function Sidebar({
  collapsed,
  canToggle,
}: {
  collapsed: boolean;
  canToggle: boolean;
}) {
  const { data: session } = useSession();
  const views = useViews();
  const conn = useConnection();
  const automations = visible(automationsNav.items, session);
  const system = visible(systemNav.items, session);

  return (
    <aside
      aria-label="Sidebar"
      className={cn(
        "sticky top-0 flex h-dvh shrink-0 flex-col border-r border-subtle bg-sidebar transition-[width] duration-200 ease-orbit",
        collapsed ? "w-[var(--rail-width)]" : "w-[var(--sidebar-width)]",
      )}
    >
      <div
        className={cn(
          "flex h-14 shrink-0 items-center",
          collapsed ? "justify-center" : "justify-between pr-2.5 pl-5",
        )}
      >
        <Link
          to="/today"
          aria-label="Orbit, go to Today"
          className="rounded-md"
        >
          {collapsed ? (
            <Logo variant="mark" size={24} title="" />
          ) : (
            <Logo variant="full" size={22} title="" />
          )}
        </Link>
        {canToggle && !collapsed && (
          <IconButton
            label="Collapse sidebar"
            shortcut="["
            icon={<PanelLeftClose />}
            size="icon-sm"
            onClick={toggleSidebar}
            tooltipSide="right"
          />
        )}
      </div>

      <div
        className={cn(
          "shrink-0 pb-2",
          collapsed ? "flex justify-center px-2.5" : "px-3",
        )}
      >
        {collapsed ? (
          <Tooltip content="Quick capture" shortcut="c" side="right">
            <button
              type="button"
              onClick={() => openComposer()}
              aria-label="Quick capture"
              className="flex size-10 items-center justify-center rounded-md border border-default bg-surface text-accent-fg transition-colors hover:border-strong hover:bg-surface-hover"
            >
              <Zap className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </Tooltip>
        ) : (
          <button
            type="button"
            onClick={() => openComposer()}
            className="group flex h-9 w-full items-center gap-2.5 rounded-md border border-default bg-surface pr-1.5 pl-2.5 text-[13px] font-medium text-primary transition-colors duration-150 ease-orbit hover:border-strong hover:bg-surface-hover"
          >
            <Zap
              className="size-4 text-accent-fg"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <span className="flex-1 text-left">Quick capture</span>
            <KbdCombo combo="c" />
          </button>
        )}
      </div>

      <nav
        aria-label="Primary"
        className={cn(
          "no-scrollbar min-h-0 flex-1 overflow-y-auto pb-4",
          collapsed ? "px-2.5" : "px-3",
        )}
      >
        <NavGroup label="Smart views" collapsed={collapsed} first>
          {views.smart.map((v) => (
            <NavLink
              key={v.slug}
              to={v.path}
              label={v.name}
              icon={resolveIcon(v.icon)}
              count={v.count}
              collapsed={collapsed}
              shortcut={v.shortcut}
            />
          ))}
        </NavGroup>

        <NavGroup
          label="Views"
          collapsed={collapsed}
          action={<NewMenu collapsed={collapsed} />}
        >
          <SidebarViews collapsed={collapsed} />
        </NavGroup>

        {automations.length > 0 && (
          <NavGroup label="Automations" collapsed={collapsed}>
            {automations.map((n) => (
              <NavLink
                key={n.id}
                to={n.to}
                label={n.label}
                icon={n.icon}
                collapsed={collapsed}
              />
            ))}
          </NavGroup>
        )}

        <NavGroup label="System" collapsed={collapsed}>
          {system.map((n) => (
            <NavLink
              key={n.id}
              to={n.to}
              label={n.label}
              icon={n.icon}
              collapsed={collapsed}
              shortcut={n.shortcut}
            />
          ))}
        </NavGroup>
      </nav>

      <div
        className={cn(
          "shrink-0 border-t border-subtle",
          collapsed
            ? "flex flex-col items-center gap-1.5 px-2.5 py-3"
            : "px-3 pt-2.5 pb-3",
        )}
      >
        {collapsed ? (
          <>
            {canToggle && (
              <IconButton
                label="Expand sidebar"
                shortcut="["
                icon={<PanelLeftOpen />}
                onClick={toggleSidebar}
                tooltipSide="right"
              />
            )}
            <Tooltip content={conn.label} side="right">
              <span
                role="status"
                aria-label={conn.label}
                className="flex size-10 items-center justify-center"
              >
                <ConnectionDot state={conn.state} />
              </span>
            </Tooltip>
            <SyncStatus variant="rail" />
            <UserMenu compact side="right" />
          </>
        ) : (
          <>
            <div
              role="status"
              className="mb-1.5 flex h-7 items-center gap-2 px-2 text-meta font-normal text-muted"
            >
              <ConnectionDot state={conn.state} />
              {conn.label}
            </div>
            <SyncStatus variant="sidebar" />
            <UserMenu />
          </>
        )}
      </div>
    </aside>
  );
}

/** NewMenu is the "+" beside the Views title: New view and New folder. */
function NewMenu({ collapsed }: { collapsed: boolean }) {
  const trigger = (
    <DropdownMenuTrigger asChild>
      <button
        type="button"
        aria-label="Add view or folder"
        className={cn(
          "flex items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-hover hover:text-primary",
          collapsed
            ? "size-10 pointer-coarse:size-11"
            : "size-6 pointer-coarse:size-11",
        )}
      >
        <Plus className="size-4" strokeWidth={1.75} aria-hidden="true" />
      </button>
    </DropdownMenuTrigger>
  );
  return (
    <DropdownMenu>
      {collapsed ? (
        <Tooltip content="Add view or folder" side="right">
          {trigger}
        </Tooltip>
      ) : (
        trigger
      )}
      <DropdownMenuContent align={collapsed ? "start" : "end"} className="w-44">
        <DropdownMenuItem onSelect={() => openNewView()}>
          <Plus strokeWidth={1.75} /> New view
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => openNewFolder()}>
          <FolderPlus strokeWidth={1.75} /> New folder
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function NavGroup({
  label,
  collapsed,
  first,
  action,
  children,
}: {
  label: string;
  collapsed: boolean;
  first?: boolean;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const id = React.useId();
  return (
    <div
      className={cn(
        first
          ? "mt-2"
          : collapsed
            ? "mt-3 border-t border-subtle pt-3"
            : "mt-6",
      )}
    >
      {!collapsed && (
        <div className="mb-1 flex items-center justify-between pr-1 pl-2.5">
          <p id={id} className="text-micro text-muted">
            {label}
          </p>
          {action}
        </div>
      )}
      {collapsed && action && (
        <div className="mb-1 flex justify-center">{action}</div>
      )}
      <ul
        className="flex flex-col gap-px"
        aria-labelledby={collapsed ? undefined : id}
        aria-label={collapsed ? label : undefined}
      >
        {children}
      </ul>
    </div>
  );
}

const itemClass = (collapsed: boolean) =>
  cn(
    "group relative flex items-center rounded-md text-[14px] font-medium text-secondary transition-colors duration-150 ease-orbit",
    "hover:bg-surface-hover hover:text-primary",
    "data-[status=active]:bg-surface-hover data-[status=active]:text-primary",
    collapsed ? "size-10 justify-center" : "h-8 gap-2.5 px-2.5",
  );

interface NavLinkProps {
  to: string;
  params?: Record<string, string>;
  label: string;
  icon: LucideIcon;
  count?: number;
  collapsed: boolean;
  shortcut?: string;
}

function NavLink({
  to,
  params,
  label,
  icon: Icon,
  count,
  collapsed,
  shortcut,
}: NavLinkProps) {
  const link = (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- nav targets are data-driven paths
    <Link
      to={to as any}
      params={params as any}
      className={itemClass(collapsed)}
      aria-label={
        collapsed ? (count ? `${label}, ${count}` : label) : undefined
      }
    >
      <Icon
        className="size-4 shrink-0 text-muted transition-colors group-hover:text-secondary group-data-[status=active]:text-accent-fg"
        strokeWidth={1.75}
        aria-hidden="true"
      />
      {!collapsed && <span className="min-w-0 flex-1 truncate">{label}</span>}
      {!collapsed && count !== undefined && count > 0 && (
        <span className="font-mono text-micro text-muted tabular group-data-[status=active]:text-secondary">
          {count}
        </span>
      )}
      {collapsed && count !== undefined && count > 0 && (
        <span
          aria-hidden="true"
          className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-accent"
        />
      )}
    </Link>
  );
  return (
    <li>
      {collapsed ? (
        <Tooltip
          content={count ? `${label} · ${count}` : label}
          shortcut={shortcut}
          side="right"
        >
          {link}
        </Tooltip>
      ) : (
        link
      )}
    </li>
  );
}
