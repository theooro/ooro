import { config } from '../config.js'
import type { GuestCampaignOrder } from './guest-orders.js'
import { fromMinorUnits } from './money.js'

export type TransactionalEmail = { to: string; subject: string; text: string; html: string }
export interface TransactionalEmailProvider { send(message: TransactionalEmail): Promise<'SENT' | 'SIMULATED'> }
export class LogEmailProvider implements TransactionalEmailProvider { async send(message: TransactionalEmail) { console.info(JSON.stringify({ email: 'SIMULATED', to: message.to, subject: message.subject })); return 'SIMULATED' as const } }
export class ResendEmailProvider implements TransactionalEmailProvider { async send(message: TransactionalEmail) { if (!config.emailProviderApiKey) throw new Error('EMAIL_PROVIDER_API_KEY is not configured'); const response = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${config.emailProviderApiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: config.emailFrom, to: [message.to], subject: message.subject, text: message.text, html: message.html }) }); if (!response.ok) throw new Error(`Email provider failed: ${response.status}`); return 'SENT' as const } }
export const emailProvider: TransactionalEmailProvider = config.nodeEnv === 'production' ? new ResendEmailProvider() : new LogEmailProvider()
export async function sendOrderConfirmation(order: GuestCampaignOrder) { const amount = fromMinorUnits(BigInt(order.amountMinor), order.currency); const message = { to: order.email, subject: 'OORO — Payment received for your Tirupati campaign', text: `Hi ${order.name},\n\nYour OORO campaign booking has been received.\n\nOrder: ${order.orderNumber}\nCampaign: ${order.city} · ${order.campaignDurationDays} Days · ${order.autos} Autos · ${order.hoursPerDay} Hours / Day\nAmount Paid: ₹${amount}\nPhone: ${order.phone}\n\nOur team will contact you to collect your campaign creative and confirm the launch schedule.\n\nThank you,\nOORO`, html: `<h2>Hi ${escapeHtml(order.name)},</h2><p>Your OORO campaign booking has been received.</p><p><b>Order:</b> ${escapeHtml(order.orderNumber)}<br/><b>Campaign:</b> ${escapeHtml(order.city)} · ${order.campaignDurationDays} Days · ${order.autos} Autos · ${order.hoursPerDay} Hours / Day<br/><b>Amount Paid:</b> ₹${amount}<br/><b>Phone:</b> ${escapeHtml(order.phone)}</p><p>Our team will contact you to collect your campaign creative and confirm the launch schedule.</p><p>Thank you,<br/>OORO</p>` }; return emailProvider.send(message) }
export async function sendAdminPasswordSetupEmail(to: string, name: string | null, url: string) { const greeting = name ? `Hi ${escapeHtml(name)},` : 'Hi,'; return emailProvider.send({ to, subject: 'OORO — Set your admin password', text: `${name ? `Hi ${name},` : 'Hi,'}\n\nSet your OORO admin password using this one-time link:\n${url}\n\nThe link expires soon and can only be used once. If you did not expect this email, contact your OORO security administrator.`, html: `<p>${greeting}</p><p>Set your OORO admin password using this one-time link:</p><p><a href="${escapeHtml(url)}">Set admin password</a></p><p>The link expires soon and can only be used once. If you did not expect this email, contact your OORO security administrator.</p>` }) }
export async function sendAdminPasswordResetEmail(to: string, name: string | null, url: string) { const greeting = name ? `Hi ${escapeHtml(name)},` : 'Hi,'; return emailProvider.send({ to, subject: 'OORO — Reset your admin password', text: `${name ? `Hi ${name},` : 'Hi,'}\n\nReset your OORO admin password using this one-time link:\n${url}\n\nThe link expires in 10 minutes and can only be used once. If you did not request this, you can ignore this email.`, html: `<p>${greeting}</p><p>Reset your OORO admin password using this one-time link:</p><p><a href="${escapeHtml(url)}">Reset admin password</a></p><p>The link expires in 10 minutes and can only be used once. If you did not request this, you can ignore this email.</p>` }) }
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character] ?? character))

export async function sendAdminInvitationEmail(to: string, name: string, url: string) {
  return emailProvider.send({
    to,
    subject: 'OORO — Administrator invitation',
    text: `Hi ${name},\n\nYou have been invited to administer OORO. Accept your invitation here:\n${url}\n\nThis link expires in 48 hours, is single-use, and requires your own password. If unexpected, ignore this email.`,
    html: `<p>Hi ${escapeHtml(name)},</p><p>You have been invited to administer OORO.</p><p><a href="${escapeHtml(url)}">Accept invitation</a></p><p>Expires in 48 hours and can only be used once.</p>`,
  })
}

export async function sendDriverEmailOtp(to: string, code: string) {
  return emailProvider.send({
    to,
    subject: 'Your OORO Driver verification code',
    text: `Your OORO Driver verification code is ${code}. It expires in 5 minutes. If you did not request this code, you can ignore this email.`,
    html: `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto"><div style="background:#dfff00;padding:18px 22px;font-weight:700;letter-spacing:1px">OORO DRIVER</div><div style="padding:28px 22px"><p>Your verification code is:</p><p style="font-size:32px;font-weight:700;letter-spacing:8px;margin:22px 0">${code}</p><p>This code expires in 5 minutes and can only be used once.</p><p style="color:#666;font-size:13px">If you did not request this code, you can ignore this email.</p></div></div>`,
  })
}
