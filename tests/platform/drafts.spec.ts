import { test, expect } from "@playwright/test";
import { DRAFT_TTL, draftIsCurrent, draftStrings } from "../../lib/onboarding/drafts";
import { singleFlightRefresh } from "../../lib/auth/session-refresh";
import { safeStaffReturnPath } from "../../lib/auth/safe-staff-return";
test("drafts expire in seven days and never restore secret or unknown properties", () => {
  const now=Date.now(); expect(draftIsCurrent(now,now)).toBe(true); expect(draftIsCurrent(now-DRAFT_TTL,now)).toBe(false); expect(draftIsCurrent(now+1,now)).toBe(false); expect(draftIsCurrent(undefined,now)).toBe(false);
  expect(draftStrings({name:"Local draft",password:"not permitted",token:"not permitted",name2:4},["name"])).toEqual({name:"Local draft"});
  expect(draftStrings(null,["name"])).toEqual({});
});
test("refresh requests coalesce in flight, recover from failure and never replay-cache resolved tokens", async () => {
  let calls=0; let release!:()=>void; const gate=new Promise<void>(resolve=>{release=resolve;});
  const run=async()=>{calls++;await gate;return "rotated-test-value";};
  const one=singleFlightRefresh("test-refresh",run),two=singleFlightRefresh("test-refresh",run);release();expect(await Promise.all([one,two])).toEqual(["rotated-test-value","rotated-test-value"]);expect(calls).toBe(1);
  await singleFlightRefresh("test-refresh",run);expect(calls).toBe(2);
  await expect(singleFlightRefresh("test-failure",async()=>{throw new Error("Unavailable");})).rejects.toThrow("Unavailable");
  expect(await singleFlightRefresh("test-failure",async()=>"recovered")).toBe("recovered");
});
test("staff return URLs reject external destinations, auth loops and prefix lookalikes", () => {
  for(const value of ["https://untrusted.example","//untrusted.example","/administrator","/admin/../login","/admin/login","/admin\\bad","/api/auth/admin/resume"] )expect(safeStaffReturnPath(value)).toBe("/admin");
  expect(safeStaffReturnPath("/admin/verifications?type=BRAND")).toBe("/admin/verifications?type=BRAND");
  expect(safeStaffReturnPath("/hr/login","/hr")).toBe("/hr");expect(safeStaffReturnPath("/hr","/hr")).toBe("/hr");
});
