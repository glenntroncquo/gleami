import { localeConfig, type Language, type Locale } from "@/lib/i18n";

export type LoginCopy = {
  back: string;
  chooserTitle: string;
  customersTitle: string;
  customersSubtitle: string;
  professionalsTitle: string;
  professionalsSubtitle: string;
  clientsTitle: string;
  clientsBody: string;
  codeHint: string;
  continue: string;
  or: string;
  google: string;
  apple: string;
  businessAccount: string;
  goToProfessionals: string;
};

const nl: LoginCopy = {
  back: "Terug",
  chooserTitle: "Registreren/inloggen",
  customersTitle: "Gleami voor klanten",
  customersSubtitle: "Reserveer salons bij jou in de buurt",
  professionalsTitle: "Gleami voor professionals",
  professionalsSubtitle: "Beheer je salon en laat hem groeien",
  clientsTitle: "Gleami voor klanten",
  clientsBody:
    "Maak een account aan of log in om afspraken te maken en te beheren",
  codeHint: "We sturen je een verificatiecode.",
  continue: "Doorgaan",
  or: "OF",
  google: "Ga verder met Google",
  apple: "Ga verder met Apple",
  businessAccount: "Heb je een zakelijk account?",
  goToProfessionals: "Ga naar Gleami voor professionals",
};

const fr: LoginCopy = {
  back: "Retour",
  chooserTitle: "S’inscrire / se connecter",
  customersTitle: "Gleami pour les clients",
  customersSubtitle: "Réservez des salons près de chez vous",
  professionalsTitle: "Gleami pour les professionnels",
  professionalsSubtitle: "Gérez votre salon et faites-le grandir",
  clientsTitle: "Gleami pour les clients",
  clientsBody:
    "Créez un compte ou connectez-vous pour prendre et gérer des rendez-vous",
  codeHint: "Nous vous envoyons un code de vérification.",
  continue: "Continuer",
  or: "OU",
  google: "Continuer avec Google",
  apple: "Continuer avec Apple",
  businessAccount: "Vous avez un compte professionnel ?",
  goToProfessionals: "Aller sur Gleami pour les professionnels",
};

const en: LoginCopy = {
  back: "Back",
  chooserTitle: "Sign up / log in",
  customersTitle: "Gleami for customers",
  customersSubtitle: "Book salons near you",
  professionalsTitle: "Gleami for professionals",
  professionalsSubtitle: "Manage your salon and help it grow",
  clientsTitle: "Gleami for customers",
  clientsBody: "Create an account or log in to book and manage appointments",
  codeHint: "We’ll send you a verification code.",
  continue: "Continue",
  or: "OR",
  google: "Continue with Google",
  apple: "Continue with Apple",
  businessAccount: "Have a business account?",
  goToProfessionals: "Go to Gleami for professionals",
};

const de: LoginCopy = {
  back: "Zurück",
  chooserTitle: "Registrieren / Anmelden",
  customersTitle: "Gleami für Kunden",
  customersSubtitle: "Buche Salons in deiner Nähe",
  professionalsTitle: "Gleami für Professionals",
  professionalsSubtitle: "Verwalte deinen Salon und lass ihn wachsen",
  clientsTitle: "Gleami für Kunden",
  clientsBody:
    "Erstelle ein Konto oder melde dich an, um Termine zu buchen und zu verwalten",
  codeHint: "Wir schicken dir einen Bestätigungscode.",
  continue: "Weiter",
  or: "ODER",
  google: "Weiter mit Google",
  apple: "Weiter mit Apple",
  businessAccount: "Hast du ein Geschäftskonto?",
  goToProfessionals: "Zu Gleami für Professionals",
};

const byLanguage: Record<Language, LoginCopy> = { nl, fr, en, de };

export function loginCopy(locale: Locale): LoginCopy {
  return byLanguage[localeConfig[locale].language];
}
