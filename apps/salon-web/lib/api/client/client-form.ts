import type { ClientHistoryClient } from "@/lib/api/client/queries/fetch-client-history";

export type ClientFormValues = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  isBusiness: boolean;
  companyName: string;
  vatNumber: string;
  billingStreet: string;
  billingPostal: string;
  billingCity: string;
  peppolId: string;
};

export type ClientFormField = keyof ClientFormValues;

export function clientFormValues(client?: ClientHistoryClient): ClientFormValues {
  return {
    firstName: client?.first_name ?? "",
    lastName: client?.last_name ?? "",
    email: client?.email ?? "",
    phone: client?.phone ?? "",
    isBusiness: client?.is_business ?? false,
    companyName: client?.company_name ?? "",
    vatNumber: client?.vat_number ?? "",
    billingStreet: client?.billing_street ?? "",
    billingPostal: client?.billing_postal_code ?? "",
    billingCity: client?.billing_city ?? "",
    peppolId: client?.peppol_id ?? "",
  };
}

export function clientRow(values: ClientFormValues) {
  return {
    first_name: values.firstName.trim(),
    last_name: values.lastName.trim(),
    email: values.email.trim() || null,
    phone: values.phone.trim() || null,
    is_business: values.isBusiness,
    company_name: values.companyName.trim() || null,
    vat_number: values.vatNumber.trim() || null,
    billing_street: values.billingStreet.trim() || null,
    billing_postal_code: values.billingPostal.trim() || null,
    billing_city: values.billingCity.trim() || null,
    peppol_id: values.peppolId.trim() || null,
  };
}

/** Imported clients can lack an email, and must stay editable without one. */
export function missingClientFields(
  values: ClientFormValues,
  { emailOptional = false }: { emailOptional?: boolean } = {},
): ClientFormField[] {
  const required: ClientFormField[] = ["firstName", "lastName"];
  if (!emailOptional) required.push("email");
  return required.filter((field) => !String(values[field]).trim());
}
