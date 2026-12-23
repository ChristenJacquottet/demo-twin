import { TENANTS, TENANT_PROFILES } from "../data/mockData";
import type { NavTab, TenantName } from "../types";

interface HeaderProps {
  tenant: TenantName;
  activeTab: NavTab;
  onTenantChange: (tenant: TenantName) => void;
  onTabChange: (tab: NavTab) => void;
}

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  dataUi: string;
}> = [
  { id: "home", label: "Home", dataUi: "nav-home" },
  { id: "search", label: "Natural Search", dataUi: "nav-search" },
  { id: "assistant", label: "Ask Acme", dataUi: "nav-assistant" },
  { id: "performance", label: "Performance", dataUi: "nav-performance" },
];

export function Header({
  tenant,
  activeTab,
  onTenantChange,
  onTabChange,
}: HeaderProps) {
  const profile = TENANT_PROFILES[tenant];

  return (
    <header className="app-header">
      <div className="header-top">
        <div className="brand-block">
          <div
            className="brand-mark"
            style={{ backgroundColor: profile.accentColor }}
            aria-hidden="true"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none">
              <rect x="3" y="13" width="4" height="8" rx="1.2" fill="white" />
              <rect
                x="10"
                y="8"
                width="4"
                height="13"
                rx="1.2"
                fill="white"
                fillOpacity="0.9"
              />
              <rect
                x="17"
                y="3"
                width="4"
                height="18"
                rx="1.2"
                fill="white"
                fillOpacity="0.8"
              />
            </svg>
          </div>
          <div className="brand-copy">
            <span className="brand-name">Acme Insights</span>
            <span className="brand-subtitle">
              Embedded Marketing Analytics · {profile.agency}
            </span>
          </div>
        </div>

        <div className="workspace-controls">
          <div
            className="workspace-chip"
            data-ui="active-workspace"
            title={profile.rlsRule}
          >
            <span
              className="workspace-dot"
              style={{ backgroundColor: profile.accentColor }}
              aria-hidden="true"
            />
            <span className="workspace-chip-name">{tenant}</span>
            <span className="workspace-chip-meta">{profile.brandScopeLabel}</span>
          </div>

          <div className="tenant-select-group">
            <label htmlFor="tenant-switcher" className="tenant-select-label">
              Workspace
            </label>
            <select
              id="tenant-switcher"
              className="tenant-select"
              data-ui="tenant-switcher"
              aria-label="Workspace tenant"
              value={tenant}
              onChange={(event) =>
                onTenantChange(event.target.value as TenantName)
              }
            >
              {TENANTS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <nav
        className="nav-tabs"
        role="tablist"
        aria-label="Acme Insights sections"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              data-ui={item.dataUi}
              className={`nav-tab ${isActive ? "nav-tab-active" : ""}`}
              onClick={() => onTabChange(item.id)}
            >
              {item.label}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
