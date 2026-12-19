import { formatDate, formatTime } from "../../notifications/format-date.ts";
import { escapeHtml } from "../../infrastructure/http/escape-html.ts";

export function formatTreatmentsList(treatments: { serviceName: string; serviceVariantName: string | null }[]) {
  return treatments
    .map((treatment) =>
      treatment.serviceVariantName
        ? `${treatment.serviceName} - ${treatment.serviceVariantName}`
        : treatment.serviceName
    )
    .join(", ");
}

export function createConfirmationEmailText(data: EmailData) {
  const {
    customerName,
    companyName,
    appointmentStart,
    appointmentEnd,
    staffName,
    treatmentsList,
    companyStreet,
    companyCity,
    companyPostalCode,
    companyCountry,
    cancelLink,
    imageUrl,
  } = data;
  const startDate = new Date(appointmentStart);
  const endDate = new Date(appointmentEnd);
  const addressParts = [];
  if (companyStreet) addressParts.push(companyStreet);
  if (companyPostalCode && companyCity) addressParts.push(`${companyPostalCode} ${companyCity}`);
  if (companyCountry) addressParts.push(companyCountry);
  const addressString = addressParts.join(", ");
  return `AFSPRAAKBEVESTIGING

Beste ${customerName},

Uw afspraak bij ${companyName} is bevestigd.

AFSPRAAKGEGEVENS:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Datum: ${formatDate(startDate)}
Tijd: ${formatTime(startDate)} - ${formatTime(endDate)}
Behandeling(en): ${treatmentsList}
Medewerker: ${staffName}${addressString ? `
Locatie: ${addressString}` : ""}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
${imageUrl ? `
UW REFERENTIEFOTO:
${imageUrl}
` : ""}
AFSPRAAK ANNULEREN:
Als u uw afspraak wilt annuleren, klik dan op de onderstaande link:
${cancelLink}

Met vriendelijke groet,
${companyName}

---
Deze email is automatisch verstuurd. Voor vragen kunt u contact opnemen met ${companyName}.`;
}

export function staffEmailHeading(isNewClient: boolean) {
  return isNewClient ? "Nieuwe klant" : "Nieuwe afspraak";
}

export function createStaffEmailText(data: EmailData) {
  const {
    appointmentStart,
    appointmentEnd,
    staffName,
    treatmentsList,
    customerName,
    customerEmail,
    customerPhone,
    appointmentNotes,
    companyName,
    isNewClient,
    imageUrl,
  } = data;
  const startDate = new Date(appointmentStart);
  const endDate = new Date(appointmentEnd);
  const heading = staffEmailHeading(isNewClient).toUpperCase();
  return `${heading}

KLANTGEGEVENS:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Naam: ${customerName}
Email: ${customerEmail}
Telefoon: ${customerPhone || "Niet opgegeven"}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

AFSPRAAKDETAILS:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Datum: ${formatDate(startDate)}
Tijd: ${formatTime(startDate)} - ${formatTime(endDate)}
Behandeling(en): ${treatmentsList}
Medewerker: ${staffName}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

${appointmentNotes ? `NOTITIES:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
${appointmentNotes}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

` : ""}${imageUrl ? `REFERENTIEFOTO VAN DE KLANT:
${imageUrl}

` : ""}Met vriendelijke groet,
${companyName}

---
Deze email is automatisch verstuurd vanuit het afsprakenplanningssysteem.`;
}

export type EmailData = {
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  companyName: string;
  companyStreet: string;
  companyCity: string;
  companyPostalCode: string;
  companyCountry: string;
  appointmentStart: string;
  appointmentEnd: string;
  staffName: string;
  treatmentsList: string;
  appointmentNotes: string | null;
  cancelLink: string;
  isNewClient: boolean;
  /** Public URL of the client's reference image; null omits the image block. */
  imageUrl: string | null;
};

/** Linked inline image: clients that block remote images still get a clickable link. */
function referenceImageHtml(imageUrl: string | null, heading: string) {
  if (!imageUrl) return "";
  const url = escapeHtml(imageUrl);
  return `<h3>${heading}:</h3>
<p><a href="${url}" target="_blank"><img src="${url}" alt="${heading}" width="300" style="display: block; max-width: 100%; height: auto; border: 1px solid #ddd; border-radius: 5px;"></a><br>
<a href="${url}" target="_blank">Foto bekijken</a></p>
`;
}

export function createSimpleHtmlEmail(data: EmailData, isStaff = false) {
  const {
    customerName,
    companyName,
    appointmentStart,
    appointmentEnd,
    staffName,
    treatmentsList,
    companyStreet,
    companyCity,
    companyPostalCode,
    companyCountry,
    cancelLink,
    customerEmail,
    customerPhone,
    appointmentNotes,
    isNewClient,
    imageUrl,
  } = data;
  const startDate = new Date(appointmentStart);
  const endDate = new Date(appointmentEnd);
  const addressParts = [];
  if (companyStreet) addressParts.push(companyStreet);
  if (companyPostalCode && companyCity) addressParts.push(`${companyPostalCode} ${companyCity}`);
  if (companyCountry) addressParts.push(companyCountry);
  const addressString = addressParts.join(", ");
  if (isStaff) {
    const heading = staffEmailHeading(isNewClient);
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>${heading}</title>
</head>
<body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">

<h2>${heading}</h2>

<h3>Klantgegevens:</h3>
<p>
<strong>Naam:</strong> ${customerName}<br>
<strong>Email:</strong> ${customerEmail}<br>
<strong>Telefoon:</strong> ${customerPhone || "Niet opgegeven"}
</p>

<h3>Afspraakdetails:</h3>
<p>
<strong>Datum:</strong> ${formatDate(startDate)}<br>
<strong>Tijd:</strong> ${formatTime(startDate)} - ${formatTime(endDate)}<br>
<strong>Behandeling(en):</strong> ${treatmentsList}<br>
<strong>Medewerker:</strong> ${staffName}
</p>

${appointmentNotes ? `<h3>Notities:</h3><p>${appointmentNotes.replace(/\n/g, "<br>")}</p>` : ""}
${referenceImageHtml(imageUrl, "Referentiefoto van de klant")}

<p>Met vriendelijke groet,<br>${companyName}</p>

</body>
</html>`;
  }
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>Afspraakbevestiging</title>
</head>
<body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">

<h2>Afspraakbevestiging</h2>

<p>Beste ${customerName},</p>
<p>Uw afspraak bij <strong>${companyName}</strong> is bevestigd.</p>

<h3>Afspraakgegevens:</h3>
<p>
<strong>Datum:</strong> ${formatDate(startDate)}<br>
<strong>Tijd:</strong> ${formatTime(startDate)} - ${formatTime(endDate)}<br>
<strong>Behandeling(en):</strong> ${treatmentsList}<br>
<strong>Medewerker:</strong> ${staffName}${addressString ? `<br><strong>Locatie:</strong> ${addressString}` : ""}
</p>
${referenceImageHtml(imageUrl, "Uw referentiefoto")}
<p><a href="${cancelLink}" style="background: #dc3545; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px; display: inline-block;">Afspraak annuleren</a></p>

<p>Met vriendelijke groet,<br>${companyName}</p>

</body>
</html>`;
}
