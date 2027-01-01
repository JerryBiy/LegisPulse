// Visibility only. Data access is always checked by the server.
export const pulseEnabled = import.meta.env.VITE_PULSE_2 !== "false";
export const civicEnabled = pulseEnabled && import.meta.env.VITE_MUNICIPAL_ENABLED !== "false";
