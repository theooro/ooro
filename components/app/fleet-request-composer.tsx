"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight } from "lucide-react";
import {
  WorkspaceButton,
  WorkspaceDialog,
  WorkspaceError,
  WorkspaceNotice,
  workspaceFetch,
} from "./workspace-ui";
import {
  requestTypes,
  type FleetRequestType,
  type FleetScreen,
  type FleetVehicle,
} from "./fleet-model";

type Intent = {
  requestType: FleetRequestType;
  idempotencyKey: string;
  details: { description: string; vehicleId?: string; displayId?: string };
};
export function FleetRequestComposer({
  open,
  onClose,
  initialType,
  initialVehicleId,
  vehicles,
  screens,
  online,
  onSuccess,
  onDenied,
}: {
  open: boolean;
  onClose: () => void;
  initialType: FleetRequestType;
  initialVehicleId: string;
  vehicles: FleetVehicle[];
  screens: FleetScreen[];
  online: boolean;
  onSuccess: (message: string) => void;
  onDenied: (status: number) => void;
}) {
  const [type, setType] = useState(initialType);
  const [vehicleId, setVehicleId] = useState(initialVehicleId);
  const [displayId, setDisplayId] = useState("");
  const [description, setDescription] = useState("");
  const [review, setReview] = useState(false);
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [busy, setBusy] = useState(false);
  const intent = useRef<Intent | null>(null);
  const sending = useRef(false);
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open && !intent.current) {
      setType(initialType);
      setVehicleId(initialVehicleId);
      setDisplayId("");
      setReview(false);
      setError("");
    }
  }, [open, initialType, initialVehicleId]);
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);
  const availableScreens = screens.filter(
    (screen) => screen.vehicle.id === vehicleId,
  );
  function check(event: FormEvent) {
    event.preventDefault();
    if (description.trim().length < 10 || description.trim().length > 1000) {
      setError("Describe your request using 10–1000 characters.");
      return;
    }
    setError("");
    setReview(true);
  }
  async function send() {
    if (sending.current || !online) return;
    if (!intent.current)
      intent.current = {
        requestType: type,
        idempotencyKey: crypto.randomUUID(),
        details: {
          description: description.trim(),
          ...(vehicleId ? { vehicleId } : {}),
          ...(displayId ? { displayId } : {}),
        },
      };
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await workspaceFetch<{
        id: string;
        status: string;
        duplicate: boolean;
      }>("/api/fleet/requests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(intent.current),
        signal: AbortSignal.timeout(20_000),
      });
      intent.current = null;
      setUncertain(false);
      setReview(false);
      setDescription("");
      onSuccess(
        result.duplicate
          ? "This request was already received."
          : `Request sent for review. Ref ${result.id.slice(0, 8)}`,
      );
    } catch (cause) {
      const failure =
        cause instanceof WorkspaceError
          ? cause
          : new WorkspaceError(
              "We could not confirm whether your request was received.",
            );
      if (failure.status === 401 || failure.status === 403) {
        intent.current = null;
        setDescription("");
        onDenied(failure.status);
      } else if ([400, 404, 422].includes(failure.status)) {
        intent.current = null;
        setUncertain(false);
        setReview(false);
        setError(failure.message);
      } else {
        setUncertain(true);
        setError(
          "We could not confirm your request. Check your requests before retrying. An unchanged retry will use the same reference.",
        );
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  return (
    <WorkspaceDialog
      open={open}
      title={review ? "Check your request" : "New fleet request"}
      onClose={onClose}
      busy={busy}
    >
      {error && (
        <div ref={errorRef} tabIndex={-1}>
          <WorkspaceNotice
            title={
              uncertain
                ? "Your request may have been received"
                : "Check your details"
            }
          >
            {error}
            {uncertain && (
              <a href="#requests" className="ws-inline-link" onClick={onClose}>
                Check your requests
              </a>
            )}
          </WorkspaceNotice>
        </div>
      )}
      {!online && (
        <WorkspaceNotice title="You are offline" tone="info">
          Your details stay here while this page is open. Reconnect, then tap
          Send request. Nothing is sent automatically.
        </WorkspaceNotice>
      )}
      {review ? (
        <div className="ws-form">
          <dl className="ws-review">
            <div>
              <dt>Request</dt>
              <dd>{requestTypes[type]}</dd>
            </div>
            {vehicleId && (
              <div>
                <dt>Vehicle</dt>
                <dd>
                  {
                    vehicles.find((vehicle) => vehicle.id === vehicleId)
                      ?.registrationNumber
                  }
                </dd>
              </div>
            )}
            {displayId && (
              <div>
                <dt>Screen</dt>
                <dd>
                  {screens.find((screen) => screen.id === displayId)?.name}
                </dd>
              </div>
            )}
            <div>
              <dt>Details</dt>
              <dd>{description.trim()}</dd>
            </div>
          </dl>
          <p className="ws-form-help">
            OORO reviews each request. Sending does not approve, activate or
            schedule work.
          </p>
          <div className="ws-form-actions">
            {!uncertain && (
              <WorkspaceButton
                secondary
                disabled={busy}
                onClick={() => setReview(false)}
              >
                Edit details
              </WorkspaceButton>
            )}
            <WorkspaceButton
              disabled={busy || !online}
              onClick={() => void send()}
            >
              {busy
                ? "Sending…"
                : uncertain
                  ? "Retry unchanged request"
                  : "Send request"}
              {!busy && <ArrowRight size={16} aria-hidden="true" />}
            </WorkspaceButton>
          </div>
        </div>
      ) : (
        <form className="ws-form" onSubmit={check}>
          <label>
            What do you need?
            <select
              value={type}
              onChange={(event) =>
                setType(event.target.value as FleetRequestType)
              }
            >
              {Object.entries(requestTypes).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Related vehicle (optional)
            <select
              value={vehicleId}
              onChange={(event) => {
                setVehicleId(event.target.value);
                setDisplayId("");
              }}
            >
              <option value="">Not linked to a vehicle</option>
              {vehicles.map((vehicle) => (
                <option value={vehicle.id} key={vehicle.id}>
                  {vehicle.registrationNumber}
                </option>
              ))}
            </select>
          </label>
          {availableScreens.length > 0 && (
            <label>
              Related screen (optional)
              <select
                value={displayId}
                onChange={(event) => setDisplayId(event.target.value)}
              >
                <option value="">Not linked to a screen</option>
                {availableScreens.map((screen) => (
                  <option value={screen.id} key={screen.id}>
                    {screen.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Describe what you need
            <textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              required
              minLength={10}
              maxLength={1000}
              aria-describedby="fleet-description-help"
              placeholder="Tell us what happened or what you need help with."
            />
            <small id="fleet-description-help">
              Use 10–1000 characters. Include only information needed for this
              request.
            </small>
          </label>
          <div className="ws-form-actions">
            <WorkspaceButton secondary onClick={onClose}>
              Cancel
            </WorkspaceButton>
            <WorkspaceButton type="submit">
              Review request
              <ArrowRight size={16} aria-hidden="true" />
            </WorkspaceButton>
          </div>
        </form>
      )}
    </WorkspaceDialog>
  );
}
