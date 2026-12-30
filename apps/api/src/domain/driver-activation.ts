import type { PrismaClient } from '@prisma/client'
import { consentEnforced, missingConsents, trackingConsentedSince } from './driver-consent.js'

export const REQUIRED_DRIVER_DOCUMENTS = ['AADHAAR', 'PAN', 'DRIVING_LICENCE', 'RC']

export const expired = (document: { expiresAt?: Date | null }, now = new Date()) => Boolean(document.expiresAt && document.expiresAt <= now)

export async function getDriverActivationEligibility(prisma: PrismaClient, driverId: string) {
  const driver = await prisma.driver.findUnique({ where: { id: driverId }, include: { user: true, documents: true, vehicles: { include: { displays: true } }, consents: { include: { agreementVersion: true } }, beneficiaries: true } })
  if (!driver) return { eligible: false, reasons: ['DRIVER_NOT_FOUND'], advertisingEligible: false }
  const verifiedDocuments = new Set(driver.documents.filter((document) => document.status === 'VERIFIED' && !expired(document)).map((document) => document.documentType))
  const missingDocuments = REQUIRED_DRIVER_DOCUMENTS.filter((type) => !verifiedDocuments.has(type))
  const requiredAgreements = await prisma.agreementVersion.findMany({ where: { required: true }, select: { id: true, type: true, version: true } })
  const acceptedAgreements = new Set(driver.consents.filter((consent) => !consent.revokedAt).map((consent) => consent.agreementVersionId))
  const missingAgreements = requiredAgreements.filter((agreement) => !acceptedAgreements.has(agreement.id)).map((agreement) => agreement.id)
  const consentsNeeded = await missingConsents(prisma, driverId)
  // Before enforcement either the earlier permission grants or both current consents will do.
  const permissionsMissing = !consentEnforced() && !(await trackingConsentedSince(prisma, driverId))
  // A vehicle approved against a certificate stays usable only while that certificate does.
  const usableCertificates = new Set(driver.documents.filter((document) => document.documentType === 'RC' && document.status === 'VERIFIED' && !expired(document)).map((document) => document.id))
  const verifiedVehicle = driver.vehicles.find((vehicle) => ['VERIFIED', 'ACTIVE'].includes(vehicle.status) && (!vehicle.rcDocumentId || usableCertificates.has(vehicle.rcDocumentId)))
  const reasons = [
    ...(driver.user.accountStatus !== 'ACTIVE' ? ['ACCOUNT_NOT_APPROVED'] : []),
    ...(driver.onboardingStatus !== 'APPROVED' ? ['DRIVER_NOT_APPROVED'] : []),
    ...(missingDocuments.length ? ['DOCUMENTS_INCOMPLETE'] : []),
    ...(missingAgreements.length ? ['AGREEMENTS_INCOMPLETE'] : []),
    ...(consentsNeeded.length ? ['CONSENT_REQUIRED'] : []),
    ...(permissionsMissing ? ['PERMISSIONS_INCOMPLETE'] : []),
    ...(!verifiedVehicle ? ['VEHICLE_NOT_VERIFIED'] : []),
  ]
  const display = verifiedVehicle?.displays.find((candidate) => ['READY', 'PAIRING', 'ACTIVE'].includes(candidate.state))
  return { eligible: reasons.length === 0, reasons, advertisingEligible: reasons.length === 0 && Boolean(display), missingDocuments, missingAgreements, missingConsents: consentsNeeded, vehicleId: verifiedVehicle?.id, displayId: display?.id, accountStatus: driver.user.accountStatus, onboardingStatus: driver.onboardingStatus }
}
