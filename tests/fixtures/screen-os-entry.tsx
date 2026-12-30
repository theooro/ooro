import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ScreenOsConfiguration } from "../../components/admin/screen-os-configuration";
import { PassengerRequestForm } from "../../components/passenger/request-form";
import { PulseDashboard } from "../../components/admin/pulse-dashboard";
import { LinkDashboard } from "../../components/admin/link-dashboard";
import { FinancePage } from "../../components/admin/finance-page";
const root = createRoot(document.getElementById("root")!);
root.render(<StrictMode>{location.pathname === "/finance" ? <FinancePage/> : location.pathname === "/link" ? <LinkDashboard/> : location.pathname === "/pulse" ? <PulseDashboard/> : location.pathname === "/passenger" ? <PassengerRequestForm/> : <ScreenOsConfiguration screenId="11111111-1111-4111-8111-111111111111" canManage canApproveSources/>}</StrictMode>);
