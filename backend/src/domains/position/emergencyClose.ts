export function checkEmergencyClose(
  pnlPct: number,
  emergencyThreshold: number = -3.0,
): { shouldEmergencyClose: boolean } {
  return { shouldEmergencyClose: pnlPct < emergencyThreshold };
}
