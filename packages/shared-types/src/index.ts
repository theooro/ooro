export type DeviceStatus = "UNPAIRED" | "SYNCING" | "READY" | "PLAYING" | "OFFLINE" | "DEGRADED" | "ERROR";

export interface DeviceManifestItem {
  id: string;
  campaignId: string;
  creativeId: string;
  type: "image" | "video";
  url: string;
  checksum?: string;
  durationSeconds?: number;
  priority?: number;
  startAt?: string;
  endAt?: string;
  daysOfWeek?: number[];
  startTime?: string;
  endTime?: string;
}

export interface V3SponsorCreativeReference {
  campaignId: string;
  creativeId: string;
  assetId: string;
}

/** Versioned authorization binding for the FOUR_ZONE V3 sponsor panel. */
export interface V3SponsorSlotContract {
  contractVersion: 1;
  slotId: "V3_SPONSOR";
  creative: V3SponsorCreativeReference | null;
}

export const V3_SPONSOR_CONTRACT_VERSION = 1 as const;
export const V3_SPONSOR_SLOT_ID = 'V3_SPONSOR' as const;

export interface DeviceManifestContract {
  /** Absent on legacy manifests; V3 manifests identify the FOUR_ZONE geometry. */
  layoutVersion?: 1 | 3;
  sponsorSlot?: V3SponsorSlotContract;
}

export type DisplayLayoutSelection = "V3_SPONSORED" | "FOUR_ZONE" | "AD_NAV_OFFER" | "SPLIT_50_25_25" | "FULLSCREEN_AD" | "FULLSCREEN_SERVICE" | "SPECIAL_CAMPAIGN";

export type DriverType = "INDIVIDUAL" | "FLEET_OWNER";
export type RideEventType = "RIDE_REQUESTED" | "RIDE_ACCEPTED" | "DRIVER_TO_PICKUP" | "ARRIVED_PICKUP" | "PICKUP_DETECTED" | "PASSENGER_PICKED_UP" | "RIDE_ACTIVE" | "RIDE_CANCELLED" | "RIDE_COMPLETED" | "UNKNOWN";
export type RideState = "IDLE" | "RIDE_ACCEPTED" | "TO_PICKUP" | "PICKUP_DETECTED" | "VERIFYING" | "ACTIVE_VERIFIED" | "COMPLETED" | "CANCELLED" | "SUSPICIOUS" | "REJECTED" | "MANUAL_REVIEW";
export type VerificationStatus = "VERIFIED" | "SUSPICIOUS" | "REJECTED";
export interface Driver { id: string; fullName: string; phone: string; driverType: DriverType; kycStatus: string; }
export interface Vehicle { id: string; driverId: string; type: "AUTO" | "CAB" | "RETAIL" | "OTHER"; registrationNumber: string; }
export interface Display { displayId: string; vehicleId: string; state: string; appVersion?: string; manifestVersion?: number; }
export interface RideEvent { eventId: string; rideId?: string; provider: string; eventType: RideEventType; timestamp: string; confidence: number; }
export interface ProofOfPlay { proofId: string; rideId: string; driverId: string; vehicleId: string; displayId: string; campaignId: string; creativeId: string; playbackStartedAt: string; playbackEndedAt?: string; playbackCompleted: boolean; }
export interface DeviceHealth { displayId: string; timestamp: string; networkType: string; playerState: string; freeStorageBytes?: number; manifestVersion?: number; }
