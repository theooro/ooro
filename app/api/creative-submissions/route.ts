import { NextResponse } from "next/server";
import { prepareCreativeForPlayback } from "@/lib/creative-playback";
import { currentCreativeSubmissionAccess } from "@/lib/creative-submission-access";
import { pendingCreativeSubmissionState } from "@/apps/api/src/domain/creative-submission";
import { storeCreative } from "@/lib/creative-storage";
import { requireCleanCreative } from "@/lib/creative-scan";
import { hasExpectedCreativeSignature } from "@/lib/creative-validation";
import { validateCreativeUploadInput } from "@/lib/creative-upload-policy";
import { webPrisma } from "@/lib/web-prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const { context, permission } = await currentCreativeSubmissionAccess();
  if (!context) return NextResponse.json({ error: { code: "AUTH_REQUIRED", message: "Sign in before submitting a creative." } }, { status: 401 });
  if (!permission.allowed) return NextResponse.json({ error: { code: permission.code, message: permission.message } }, { status: 403 });
  if (!context.organization) return NextResponse.json({ error: { code: "ORGANIZATION_REQUIRED", message: permission.message } }, { status: 403 });

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: { code: "CREATIVE_FILE_REQUIRED", message: "Choose an image or video file to submit." } }, { status: 422 });
  const input = validateCreativeUploadInput({ mimeType: file.type, size: file.size, fileName: file.name });
  if (!input.valid) return NextResponse.json({ error: { code: input.code, message: input.message } }, { status: 422 });
  const fileName = input.fileName;
  const { organization } = context;

  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    if (!hasExpectedCreativeSignature(bytes, file.type)) return NextResponse.json({ error: { code: "CREATIVE_CONTENT_TYPE_MISMATCH", message: "The file contents do not match the selected image or video type." } }, { status: 422 });
    // Video is scanned as uploaded too, before the transcoder reads it.
    if (file.type.startsWith("video/")) await requireCleanCreative(bytes);
    const media = await prepareCreativeForPlayback(bytes, fileName, file.type);
    if ((media.durationSeconds ?? 0) > 45) return NextResponse.json({ error: { code: "CREATIVE_VIDEO_TOO_LONG", message: "Video duration cannot exceed the 45-second campaign limit." } }, { status: 422 });
    const stored = await storeCreative(media.bytes, media.fileName, media.mimeType);
    const state = pendingCreativeSubmissionState();
    const submission = await webPrisma.$transaction(async tx => {
      const created = await tx.creativeSubmission.create({ data: {
      organizationId: organization.id,
      submitterUserId: context.account.id,
      submitterEmail: context.email,
      fileName: media.fileName,
      type: file.type.startsWith("video/") ? "VIDEO" : "IMAGE",
      status: state.status,
      storageKey: stored.storageKey,
      url: stored.url,
      checksum: stored.checksum,
      mimeType: media.mimeType,
      sizeBytes: BigInt(stored.size),
      width: media.width,
      height: media.height,
      durationSeconds: media.durationSeconds ?? 10,
      } });
      // Scheduling requires this record, so videos stored before processing existed cannot air unprocessed.
      if (media.normalized) await tx.auditLog.create({ data: { actorRole: "ADVERTISER", action: "CREATIVE_SUBMISSION_NORMALIZED", entityType: "CreativeSubmission", entityId: created.id } });
      return created;
    });
    return NextResponse.json({ data: {
      id: submission.id,
      fileName: submission.fileName,
      type: submission.type,
      status: submission.status,
      submittedAt: submission.createdAt,
      campaignId: null,
      scheduled: state.scheduled,
      playbackEligible: state.playbackEligible,
    } }, { status: 201, headers: { "cache-control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "CREATIVE_UPLOAD_FAILURE";
    if (message === "CREATIVE_INFECTED") return NextResponse.json({ error: { code: message, message: "The file failed the malware scan and was not saved." } }, { status: 422, headers: { "cache-control": "no-store" } });
    if (message === "CREATIVE_SCAN_UNAVAILABLE") return NextResponse.json({ error: { code: message, message: "Files cannot be security-checked right now, so nothing was saved. Please try again later." } }, { status: 503, headers: { "cache-control": "no-store" } });
    const status = message === "CREATIVE_PROBE_FAILED" || message === "CREATIVE_TRANSCODE_FAILED" || message === "CREATIVE_NORMALIZED_SIZE_INVALID" || message === "CREATIVE_CONTENT_TYPE_MISMATCH" ? 422 : 503;
    const code = message === "CREATIVE_PROBE_UNAVAILABLE" || message === "CREATIVE_TRANSCODER_UNAVAILABLE" ? "MEDIA_PROCESSING_UNAVAILABLE" : message === "OBJECT_STORAGE_NOT_CONFIGURED" ? "STORAGE_NOT_CONFIGURED" : /^R2_UPLOAD_FAILED_/.test(message) ? "MEDIA_STORAGE_UNAVAILABLE" : message === "CREATIVE_PROBE_FAILED" || message === "CREATIVE_TRANSCODE_FAILED" || message === "CREATIVE_NORMALIZED_SIZE_INVALID" ? "CREATIVE_MEDIA_INVALID" : "CREATIVE_SUBMISSION_UNAVAILABLE";
    const safeMessage = code === "STORAGE_NOT_CONFIGURED" ? "Creative uploads are temporarily unavailable. Please contact OORO support." : code === "MEDIA_PROCESSING_UNAVAILABLE" ? "Video processing is temporarily unavailable. Please try again later." : code === "CREATIVE_MEDIA_INVALID" ? "The selected file could not be read as valid media." : "Creative could not be submitted. Please retry.";
    return NextResponse.json({ error: { code, message: safeMessage } }, { status, headers: { "cache-control": "no-store" } });
  }
}
