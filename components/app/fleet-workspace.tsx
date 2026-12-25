"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownToLine,
  ArrowRight,
  ChevronRight,
  Clock3,
  FileText,
  Monitor,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Truck,
  Users,
  Wrench,
} from "lucide-react";
import {
  WorkspaceAccess,
  WorkspaceBadge,
  WorkspaceButton,
  WorkspaceDialog,
  WorkspaceEmpty,
  WorkspaceLoading,
  WorkspaceNotice,
  WorkspacePanel,
  formatTime,
  humanize,
  useOnline,
  useWorkspaceResource,
} from "./workspace-ui";
import { FleetRequestComposer } from "./fleet-request-composer";
import {
  openRequest,
  requestTypes,
  screenLabel,
  screenTone,
  vehicleScreen,
  type FleetData,
  type FleetRequestRow,
  type FleetRequestType,
  type FleetScreen,
  type FleetVehicle,
} from "./fleet-model";

import { WorkspaceRouteArt } from "./workspace-route-art";

export function FleetWorkspace() {
  const workspace = useWorkspaceResource<FleetData>("/api/fleet/workspace");
  const requests = useWorkspaceResource<FleetRequestRow[]>(
    "/api/fleet/requests",
  );
  const online = useOnline();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("ALL");
  const [selected, setSelected] = useState<FleetVehicle | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [requestType, setRequestType] =
    useState<FleetRequestType>("VEHICLE_ONBOARDING");
  const [contextVehicle, setContextVehicle] = useState("");
  const [submitDenied, setSubmitDenied] = useState(0);
  const [receipt, setReceipt] = useState("");
  const [showAllRequests, setShowAllRequests] = useState(false);
  const denied = [
    workspace.error?.status,
    requests.error?.status,
    submitDenied,
  ].find((status) => status === 401 || status === 403);
  const clearWorkspace = workspace.clear;
  const clearRequests = requests.clear;
  useEffect(() => {
    if (denied) {
      setSubmitDenied(denied);
      clearWorkspace();
      clearRequests();
      setSelected(null);
      setComposerOpen(false);
      setReceipt("");
    }
  }, [denied, clearWorkspace, clearRequests]);
  const data = workspace.data;
  const screensByVehicle = useMemo(() => {
    const result = new Map<string, FleetScreen[]>();
    data?.screens.forEach((screen) =>
      result.set(screen.vehicle.id, [
        ...(result.get(screen.vehicle.id) ?? []),
        screen,
      ]),
    );
    return result;
  }, [data]);
  const vehicles = (data?.vehicles ?? []).filter((vehicle) => {
    const screens = screensByVehicle.get(vehicle.id) ?? [];
    const attention = screens.some(
      (screen) =>
        ["OFFLINE", "STALE"].includes(screen.connectivity) ||
        ["STALE", "INVALID_TIMESTAMP"].includes(screen.gps.state),
    );
    return (
      `${vehicle.registrationNumber} ${vehicle.type} ${vehicle.city ?? ""}`
        .toLowerCase()
        .includes(search.trim().toLowerCase()) &&
      (filter === "ALL" ||
        (filter === "ATTENTION" && attention) ||
        (filter === "NO_SCREEN" && !screens.length))
    );
  });
  const offlineCount = data?.screens.filter(
    (screen) => screen.connectivity === "OFFLINE",
  ).length;
  const staleDevices = data?.screens.filter(
    (screen) => screen.connectivity === "STALE",
  ).length;
  const openCount = requests.data?.filter((row) =>
    openRequest(row.status),
  ).length;
  function startRequest(type: FleetRequestType, vehicleId = "") {
    setRequestType(type);
    setContextVehicle(vehicleId);
    setSelected(null);
    setComposerOpen(true);
  }
  function refresh() {
    workspace.reload();
    requests.reload();
  }
  function exportVehicles() {
    if (!data) return;
    const cell = (value: string | null) =>
      `"${String(value ?? "")
        .replace(/^[=+@-]/, "'$&")
        .replaceAll('"', '""')}"`;
    const csv = [
      ["Registration", "Type", "City", "Vehicle status"],
      ...vehicles.map((vehicle) => [
        vehicle.registrationNumber,
        vehicle.type,
        vehicle.city,
        vehicle.status,
      ]),
    ]
      .map((row) => row.map(cell).join(","))
      .join("\r\n");
    const url = URL.createObjectURL(
      new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "ooro-fleet-vehicles.csv";
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  if (denied)
    return (
      <div className="client-workspace">
        <WorkspaceAccess status={denied} />
      </div>
    );
  return (
    <div className="client-workspace">
      <div className="ws-page-heading">
        <div>
          <p className="ws-eyebrow">Your fleet. Your next move.</p>
          <h1>{data?.fleet.name ?? "Fleet overview"}</h1>
          <p>Your vehicles, screen health and operations requests.</p>
        </div>
        <div className="ws-heading-actions">
          <WorkspaceButton
            secondary
            onClick={refresh}
            disabled={!online || workspace.loading || requests.loading}
          >
            <RefreshCw size={16} aria-hidden="true" />
            Refresh
          </WorkspaceButton>
          <WorkspaceButton
            onClick={() => startRequest("VEHICLE_ONBOARDING")}
            disabled={!data}
          >
            <Plus size={17} aria-hidden="true" />
            New request
          </WorkspaceButton>
        </div>
      </div>
      {!online && (
        <WorkspaceNotice title="You are offline" tone="info">
          {data
            ? `May be out of date. Loaded at ${formatTime(workspace.loadedAt)}. Reconnect and refresh to get the latest records.`
            : "Reconnect to load your fleet. No requests will be sent automatically."}
        </WorkspaceNotice>
      )}
      {workspace.error && (
        <WorkspaceNotice
          title="Fleet records could not refresh"
          onRetry={workspace.reload}
          busy={workspace.loading}
        >
          {data
            ? `Showing the last loaded records from ${formatTime(workspace.loadedAt)}. May be out of date.`
            : workspace.error.message}
        </WorkspaceNotice>
      )}
      {receipt && (
        <WorkspaceNotice title={receipt} tone="success">
          Follow the review in Your requests. Sending does not activate a
          vehicle or schedule work.
        </WorkspaceNotice>
      )}
      <section className="ws-hero" aria-labelledby="fleet-welcome">
        <div className="ws-hero-copy">
          <p className="ws-eyebrow">A clearer view of the road ahead</p>
          <h2 id="fleet-welcome">Keep your fleet moving.</h2>
          <p>
            See what needs attention. Check your screens.
            <br />
            Take the next step, all from one place.
          </p>
          <div className="ws-hero-status">
            <span aria-hidden="true" />
            Fleet-owner workspace
          </div>
        </div>
        <WorkspaceRouteArt />
      </section>
      <section className="ws-stats" aria-label="Fleet summary">
        {[
          {
            label: "Assigned vehicles",
            value: data ? data.vehicles.length : "—",
            detail: "In your fleet",
            icon: Truck,
          },
          {
            label: "Offline screens",
            value: offlineCount ?? "—",
            detail: "Needs attention",
            icon: Monitor,
            attention: Boolean(offlineCount),
          },
          {
            label: "Stale devices",
            value: staleDevices ?? "—",
            detail: "Delayed heartbeat",
            icon: Clock3,
          },
          {
            label: "Online screens",
            value:
              data?.screens.filter((screen) => screen.connectivity === "ONLINE")
                .length ?? "—",
            detail: "Recently connected",
            icon: Monitor,
          },
          {
            label: "Total screens",
            value: data?.counts.screens ?? "—",
            detail: "Assigned to your vehicles",
            icon: Monitor,
          },
          {
            label: "Total drivers",
            value: data?.counts.drivers ?? "—",
            detail: "Drivers in your fleet records",
            icon: Users,
          },
          {
            label: "Open requests",
            value: openCount ?? "—",
            detail: requests.error
              ? "Could not refresh requests"
              : "Awaiting operations updates",
            icon: FileText,
          },
        ].map((stat) => (
          <article
            className={`ws-stat ${stat.attention ? "ws-stat-attention" : ""}`}
            key={stat.label}
          >
            <div className="ws-stat-top">
              <span>{stat.label}</span>
              <span className="ws-stat-icon">
                <stat.icon size={18} aria-hidden="true" />
              </span>
            </div>
            <div className="ws-stat-value">{stat.value}</div>
            <div className="ws-stat-detail">{stat.detail}</div>
          </article>
        ))}
      </section>
      <div className="ws-main-grid">
        <div className="ws-column">
          <WorkspacePanel
            title="Your vehicles"
            eyebrow="The fleet at a glance"
            id="vehicles"
            action={
              <button
                className="ws-icon-button"
                aria-label="Export filtered vehicles"
                onClick={exportVehicles}
                disabled={!data || !vehicles.length}
              >
                <ArrowDownToLine size={17} />
              </button>
            }
          >
            {!data ? (
              workspace.loading ? (
                <WorkspaceLoading label="Loading fleet records" />
              ) : (
                <WorkspaceEmpty
                  icon={<Truck />}
                  title="Fleet records are unavailable"
                >
                  Use Try again above to reload your vehicles.
                </WorkspaceEmpty>
              )
            ) : (
              <>
                <div className="ws-toolbar">
                  <label className="ws-search">
                    <span className="sr-only">Search vehicles</span>
                    <Search size={17} aria-hidden="true" />
                    <input
                      placeholder="Search registration, type or city"
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                    />
                  </label>
                  <label>
                    <span className="sr-only">Filter vehicles</span>
                    <select
                      className="ws-filter"
                      value={filter}
                      onChange={(event) => setFilter(event.target.value)}
                    >
                      <option value="ALL">All vehicles</option>
                      <option value="ATTENTION">Needs attention</option>
                      <option value="NO_SCREEN">No linked screen</option>
                    </select>
                  </label>
                </div>
                {!vehicles.length ? (
                  <WorkspaceEmpty
                    icon={<Truck size={24} />}
                    title={
                      data.vehicles.length
                        ? "No vehicles match"
                        : "Your fleet starts here"
                    }
                  >
                    {data.vehicles.length
                      ? "Try a different search or clear your filters."
                      : "No vehicles are assigned yet. Send a request for OORO to review."}
                  </WorkspaceEmpty>
                ) : (
                  <>
                    <div className="ws-table-wrap ws-desktop-vehicles">
                      <table className="ws-table">
                        <caption className="sr-only">
                          Vehicles and their latest reported screen health
                        </caption>
                        <thead>
                          <tr>
                            <th scope="col">Vehicle</th>
                            <th scope="col">Screen health</th>
                            <th scope="col">Last reported</th>
                            <th scope="col">
                              <span className="sr-only">View vehicle</span>
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {vehicles.map((vehicle) => {
                            const screens =
                              screensByVehicle.get(vehicle.id) ?? [];
                            const worst = vehicleScreen(screens);
                            return (
                              <tr key={vehicle.id}>
                                <td>
                                  <button
                                    className="ws-row-button"
                                    onClick={() => setSelected(vehicle)}
                                  >
                                    <strong>
                                      {vehicle.registrationNumber}
                                    </strong>
                                  </button>
                                  <small>
                                    {humanize(vehicle.type)} ·{" "}
                                    {vehicle.city || "City not recorded"}
                                  </small>
                                </td>
                                <td>
                                  {worst ? (
                                    <WorkspaceBadge
                                      tone={screenTone(worst.connectivity)}
                                    >
                                      {screenLabel(worst.connectivity)}
                                    </WorkspaceBadge>
                                  ) : (
                                    <WorkspaceBadge>
                                      No linked screen
                                    </WorkspaceBadge>
                                  )}
                                  <small>
                                    {screens.length
                                      ? `${screens.length} linked screen${screens.length === 1 ? "" : "s"}`
                                      : humanize(vehicle.status)}
                                  </small>
                                </td>
                                <td>{formatTime(worst?.lastSeenAt, true)}</td>
                                <td>
                                  <button
                                    className="ws-icon-button"
                                    aria-label={`View vehicle ${vehicle.registrationNumber}`}
                                    onClick={() => setSelected(vehicle)}
                                  >
                                    <ChevronRight size={16} />
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    <div className="ws-mobile-vehicles">
                      {vehicles.map((vehicle) => {
                        const worst = vehicleScreen(
                          screensByVehicle.get(vehicle.id) ?? [],
                        );
                        return (
                          <article className="ws-vehicle-card" key={vehicle.id}>
                            <div className="ws-vehicle-card-header">
                              <h3>{vehicle.registrationNumber}</h3>
                              {worst ? (
                                <WorkspaceBadge
                                  tone={screenTone(worst.connectivity)}
                                >
                                  {screenLabel(worst.connectivity)}
                                </WorkspaceBadge>
                              ) : (
                                <WorkspaceBadge>
                                  No linked screen
                                </WorkspaceBadge>
                              )}
                            </div>
                            <p>
                              {humanize(vehicle.type)} ·{" "}
                              {vehicle.city || "City not recorded"}
                            </p>
                            <div className="ws-vehicle-meta">
                              <span
                                className="ws-muted"
                                style={{ fontSize: 12 }}
                              >
                                Last reported
                                <br />
                                {formatTime(worst?.lastSeenAt, true)}
                              </span>
                              <button
                                className="ws-text-button"
                                aria-label={`View vehicle ${vehicle.registrationNumber}`}
                                onClick={() => setSelected(vehicle)}
                              >
                                View vehicle
                                <ChevronRight size={16} aria-hidden="true" />
                              </button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </>
                )}
                <div className="ws-list-footer">
                  <span aria-live="polite">
                    {vehicles.length} of {data.vehicles.length} vehicles
                  </span>
                  {data.vehicles.length ? (
                    (search || filter !== "ALL") && (
                      <button
                        className="ws-text-button"
                        onClick={() => {
                          setSearch("");
                          setFilter("ALL");
                        }}
                      >
                        Clear filters
                      </button>
                    )
                  ) : (
                    <button
                      className="ws-text-button"
                      onClick={() => startRequest("VEHICLE_ONBOARDING")}
                    >
                      Request a vehicle
                      <ArrowRight size={15} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </>
            )}
          </WorkspacePanel>
          <WorkspacePanel
            title="Your requests"
            eyebrow="Keep the next step in sight"
            id="requests"
            action={
              <button
                className="ws-text-button"
                onClick={() => startRequest("SCREEN_INSTALLATION")}
                disabled={!data}
              >
                New request
                <Plus size={15} aria-hidden="true" />
              </button>
            }
          >
            {requests.error && (
              <WorkspaceNotice
                title="Could not load requests"
                onRetry={requests.reload}
                busy={requests.loading}
              >
                {requests.data
                  ? "Showing your earlier loaded requests. May be out of date."
                  : "Vehicle records are still available. Try loading requests again."}
              </WorkspaceNotice>
            )}
            {!requests.data ? (
              requests.loading ? (
                <WorkspaceLoading label="Loading requests" />
              ) : null
            ) : !requests.data.length ? (
              <WorkspaceEmpty
                icon={<FileText size={24} />}
                title="Nothing waiting on you"
              >
                No requests have been sent. When you need a hand with your
                fleet, start here.
              </WorkspaceEmpty>
            ) : (
              <ul className="ws-request-list">
                {requests.data
                  .slice(0, showAllRequests ? undefined : 4)
                  .map((row) => (
                    <li key={row.id}>
                      <div className="ws-request-header">
                        <strong>
                          {requestTypes[row.requestType as FleetRequestType] ??
                            humanize(row.requestType)}
                        </strong>
                        <WorkspaceBadge
                          tone={
                            row.status === "COMPLETED"
                              ? "good"
                              : row.status === "REJECTED"
                                ? "bad"
                                : "warning"
                          }
                        >
                          {humanize(row.status)}
                        </WorkspaceBadge>
                      </div>
                      <p>{row.details.description}</p>
                      <small>
                        Sent {formatTime(row.createdAt, true)} · Ref{" "}
                        {row.id.slice(0, 8)}
                      </small>
                      {row.reviewNotes && (
                        <p>
                          <strong>OORO note:</strong> {row.reviewNotes}
                        </p>
                      )}
                      {row.scheduledFor && (
                        <p>Scheduled: {formatTime(row.scheduledFor, true)}</p>
                      )}
                      <details>
                        <summary>View request history</summary>
                        <ol
                          className="ws-timeline"
                          aria-label="Request status history"
                        >
                          {row.history.map((item, index) => (
                            <li key={`${item.createdAt}-${index}`}>
                              <strong>{humanize(item.toStatus)}</strong> ·{" "}
                              {formatTime(item.createdAt, true)}
                              {item.note && <p>{item.note}</p>}
                            </li>
                          ))}
                        </ol>
                      </details>
                    </li>
                  ))}
              </ul>
            )}
            {requests.data && requests.data.length > 4 && (
              <div className="ws-list-footer">
                <button
                  className="ws-text-button"
                  onClick={() => setShowAllRequests((value) => !value)}
                >
                  {showAllRequests
                    ? "Show recent requests"
                    : `View all ${requests.data.length} requests`}
                </button>
              </div>
            )}
          </WorkspacePanel>
        </div>
        <aside
          className="ws-column ws-aside"
          aria-label="Fleet tools and health"
        >
          <WorkspacePanel title="Make your next move">
            <div className="ws-quick-actions">
              {(
                [
                  ["VEHICLE_ONBOARDING", Truck],
                  ["SCREEN_INSTALLATION", Monitor],
                  ["DEVICE_ISSUE", Wrench],
                  ["DRIVER_ONBOARDING", Users],
                ] as const
              ).map(([type, Icon]) => (
                <button
                  key={type}
                  onClick={() => startRequest(type)}
                  disabled={!data}
                >
                  <Icon size={18} aria-hidden="true" />
                  {requestTypes[type]}
                  <ArrowRight size={15} aria-hidden="true" />
                </button>
              ))}
            </div>
          </WorkspacePanel>
          <WorkspacePanel title="Ad activity">
            <div className="ws-ads">
              <div className="ws-ads-art" aria-hidden="true">
                <Monitor size={34} strokeWidth={1} />
              </div>
              <h3>Ad activity is not available yet.</h3>
              <p>
                When verified reporting is available, this is where you’ll find
                the ads reported on your vehicles.
              </p>
            </div>
          </WorkspacePanel>
          <WorkspacePanel title="Screen health">
            <ul className="ws-health-list">
              {(["ONLINE", "STALE", "OFFLINE", "NEVER_CONNECTED"] as const).map(
                (state) => (
                  <li key={state}>
                    <WorkspaceBadge tone={screenTone(state)}>
                      {screenLabel(state)}
                    </WorkspaceBadge>
                    <strong>
                      {data
                        ? data.screens.filter(
                            (screen) => screen.connectivity === state,
                          ).length
                        : "—"}
                    </strong>
                  </li>
                ),
              )}
            </ul>
            <div className="ws-policy">
              <ShieldCheck size={14} aria-hidden="true" />
              {data?.locationPolicy.message ??
                "Only records assigned to your fleet are shown. Precise coordinates are not displayed."}
            </div>
          </WorkspacePanel>
        </aside>
      </div>
      {workspace.loadedAt && (
        <p className="ws-load-time">
          <Clock3 size={14} aria-hidden="true" />
          Loaded at {formatTime(workspace.loadedAt)} · Screen health uses the
          last server report.
        </p>
      )}
      <WorkspaceDialog
        open={Boolean(selected)}
        title={selected?.registrationNumber ?? "Vehicle details"}
        onClose={() => setSelected(null)}
      >
        {selected && (
          <>
            <dl className="ws-detail-list">
              <div>
                <dt>Vehicle type</dt>
                <dd>{humanize(selected.type)}</dd>
              </div>
              <div>
                <dt>Vehicle status</dt>
                <dd>{humanize(selected.status)}</dd>
              </div>
              <div>
                <dt>City</dt>
                <dd>{selected.city || "Not recorded"}</dd>
              </div>
              <div>
                <dt>Linked screens</dt>
                <dd>{screensByVehicle.get(selected.id)?.length ?? 0}</dd>
              </div>
            </dl>
            <h3 className="ws-detail-heading">Screen health</h3>
            {(screensByVehicle.get(selected.id) ?? []).map((screen) => (
              <div className="ws-detail-screen" key={screen.id}>
                <h3>{screen.name}</h3>
                <WorkspaceBadge tone={screenTone(screen.connectivity)}>
                  {screenLabel(screen.connectivity)}
                </WorkspaceBadge>
                <p>
                  Last seen: {formatTime(screen.lastSeenAt, true)} · GPS:{" "}
                  {humanize(screen.gps.state)}
                </p>
                {screen.gps.fixTime && (
                  <p>Location report: {formatTime(screen.gps.fixTime, true)}</p>
                )}
                {screen.connectionMessage && <p>{screen.connectionMessage}</p>}
                {screen.gps.message && <p>{screen.gps.message}</p>}
              </div>
            ))}
            {!screensByVehicle.has(selected.id) && (
              <p className="ws-muted">No screen is linked to this vehicle.</p>
            )}
            <h3 className="ws-detail-heading">Ad activity</h3>
            <p className="ws-form-help">Ad activity is not available yet.</p>
            <h3 className="ws-detail-heading">Related requests</h3>
            {requests.error ? (
              <p className="ws-form-help">Could not refresh requests.</p>
            ) : (
              <>
                {(requests.data ?? [])
                  .filter(
                    (row) =>
                      row.details.vehicleId === selected.id ||
                      screensByVehicle
                        .get(selected.id)
                        ?.some((screen) => screen.id === row.details.displayId),
                  )
                  .map((row) => (
                    <p className="ws-form-help" key={row.id}>
                      {requestTypes[row.requestType as FleetRequestType] ??
                        humanize(row.requestType)}{" "}
                      · {humanize(row.status)}
                    </p>
                  ))}
                {!requests.data?.some(
                  (row) =>
                    row.details.vehicleId === selected.id ||
                    screensByVehicle
                      .get(selected.id)
                      ?.some((screen) => screen.id === row.details.displayId),
                ) && (
                  <p className="ws-form-help">
                    {requests.data
                      ? "No requests are linked to this vehicle."
                      : "Loading requests…"}
                  </p>
                )}
              </>
            )}
            <div className="ws-form-actions">
              <WorkspaceButton secondary onClick={() => setSelected(null)}>
                Close
              </WorkspaceButton>
              <WorkspaceButton
                onClick={() => startRequest("DEVICE_ISSUE", selected.id)}
              >
                <Wrench size={16} aria-hidden="true" />
                Report a screen issue
              </WorkspaceButton>
            </div>
          </>
        )}
      </WorkspaceDialog>
      {data && (
        <FleetRequestComposer
          open={composerOpen}
          onClose={() => setComposerOpen(false)}
          initialType={requestType}
          initialVehicleId={contextVehicle}
          vehicles={data.vehicles}
          screens={data.screens}
          online={online}
          onDenied={setSubmitDenied}
          onSuccess={(message) => {
            setReceipt(message);
            setComposerOpen(false);
            requests.reload();
          }}
        />
      )}
    </div>
  );
}
