/**
 * UI copy for Gleami Marketplace. Dutch is the guest default. Signed-in
 * visitors follow preferred_language. Keys stay stable so screens do not change.
 */
import { useSyncExternalStore } from 'react';

import { de } from '@/src/i18n/de';
import { en } from '@/src/i18n/en';
import { fr } from '@/src/i18n/fr';
import { pt } from '@/src/i18n/pt';
const nl = {
  tabs: {
    discover: 'Ontdekken',
    bookings: 'Boekingen',
    profile: 'Profiel',
  },
  common: {
    back: 'Terug',
    retry: 'Opnieuw',
    cancel: 'Annuleer',
  },
  discover: {
    searchPlaceholder: 'Zoek een salon of dienst',
    searchHint: 'Salons, diensten, buurten',
    searchThisArea: 'Zoek in dit gebied',
    allCategories: 'Alles',
    exampleBanner: 'Voorbeelddata — deze salons zijn fictief',
    mapUnavailable: 'Kaart niet beschikbaar',
    mapTokenHint: 'Voeg EXPO_PUBLIC_MAPBOX_TOKEN toe om de kaart te laden. De lijst blijft werken.',
    mapWebHint: 'De kaart opent in de iOS- of Android-dev-build.',
    mapDragHint: 'Sleep om het gebied te verplaatsen',
    yourLocation: 'Jouw locatie',
    defaultCity: 'Brussel',
    results: '{{count}} salons',
    photoLabel: '{{name}}, foto {{index}} van {{total}}',
    photoHint: "Veeg horizontaal voor meer foto's.",
    emptyTitle: 'Geen salons in dit gebied',
    emptyBody: 'Verplaats de kaart of pas je zoekopdracht aan.',
    emptyQueryTitle: 'Geen salons voor deze zoekopdracht',
    emptyQueryBody: 'Probeer een andere naam of behandeling.',
    categoriesError: 'Categorieën laden lukt niet.',
    closeMapCard: 'Sluit salonkaart',
    review: '{{count}} beoordeling',
    reviews: '{{count}} beoordelingen',
  },
  availability: {
    today: 'Vandaag beschikbaar',
    tomorrow: 'Morgen',
    this_week: 'Deze week',
  },
  search: {
    title: 'Zoeken',
    placeholder: 'Kapper, massage, nagels…',
    emptyPrompt: 'Typ om salons, diensten of categorieën te zoeken.',
    noResults: 'Geen suggesties',
    category: 'Categorie',
    service: 'Dienst',
    location: 'Salon',
  },
  favorites: {
    title: 'Favorieten',
    emptyTitle: 'Nog geen favorieten',
    emptyBody: 'Bewaar salons met het hartje.',
    signInTitle: 'Log in om favorieten te bewaren',
    signInBody: 'Je likes blijven aan je account gekoppeld.',
    signIn: 'Inloggen of registreren',
    like: 'Bewaar salon',
    unlike: 'Verwijder uit favorieten',
    discover: 'Ontdek salons',
  },
  bookings: {
    title: 'Boekingen',
    signInTitle: 'Log in om je boekingen te zien',
    signInBody: 'Je afspraken blijven aan je account gekoppeld.',
    signIn: 'Inloggen of registreren',
    upcoming: 'Komend',
    past: 'Voormalige',
    appointments: 'Afspraken',
    rebook: 'Opnieuw boeken',
    at: 'om',
    item: '{{count}} item',
    items: '{{count}} items',
    duration: '{{count}} min duur',
    overview: 'Overzicht',
    total: 'Totaal',
    venue: 'Vestigingsgegevens',
    search: 'Zoek in afspraken',
    emptyTitle: 'Nog geen boekingen',
    emptyBody: 'Je afspraken verschijnen hier zodra je via Gleami boekt.',
    discover: 'Ontdek salons',
    canceled: 'Geannuleerd',
    cancel: 'Annuleren',
    cancelTitle: 'Afspraak annuleren?',
    cancelBody: 'De salon krijgt meteen een melding. Dit kan niet ongedaan worden.',
    cancelConfirm: 'Ja, annuleer',
    cancelKeep: 'Behouden',
    cancelError: 'Annuleren is niet gelukt. Probeer het opnieuw.',
  },
  profile: {
    title: 'Profiel',
    signedOutBody: 'Log in om te boeken en je favoriete salons te bewaren.',
    signIn: 'Inloggen of registreren',
    finishTitle: 'Maak je account af',
    finishBody: 'We hebben nog een paar gegevens van je nodig.',
    help: 'Hulp vragen',
    legal: 'Juridisch',
    language: 'Taal',
    linkedAccounts: 'Gekoppelde accounts',
    signOut: 'Uitloggen',
    deleteAccount: 'Account verwijderen',
    deleteTitle: 'Account verwijderen?',
    deleteBody: 'Je favorieten en inloggegevens worden gewist. Salons behouden je afspraakgeschiedenis. Dit kan niet ongedaan worden.',
    deleteConfirm: 'Verwijderen',
    deleteSalonAccount: 'Dit account hoort bij een salon. Verwijder het via Gleami voor salons.',
    missingConfig: 'Stel EXPO_PUBLIC_SUPABASE_URL en EXPO_PUBLIC_SUPABASE_ANON_KEY in, of zet EXPO_PUBLIC_USE_MOCKS=1.',
  },
  auth: {
    close: 'Sluiten',
    welcomeTitle: 'Inloggen of aanmelden',
    welcomeBody: 'We moeten verifiëren dat jij het bent',
    continueWithApple: 'Ga verder met Apple',
    continueWithGoogle: 'Ga verder met Google',
    or: 'of',
    email: 'E-mail',
    continue: 'Doorgaan',
    passwordTitle: 'Welkom terug',
    passwordBody: 'Voer je wachtwoord in om in te loggen als',
    password: 'Wachtwoord',
    showPassword: 'Toon wachtwoord',
    hidePassword: 'Verberg wachtwoord',
    forgotPassword: 'Wachtwoord vergeten?',
    signIn: 'Inloggen',
    verifyTitle: 'Bevestig je e-mailadres',
    verifyBody: 'We hebben een code naar je gestuurd op',
    codeLabel: 'Verificatiecode, 6 cijfers',
    noCode: 'Geen code ontvangen?',
    resend: 'Opnieuw verzenden',
    resendIn: 'Opnieuw verzenden over {{seconds}}s',
    resent: 'Nieuwe code verstuurd',
    completeTitle: 'Aanmelding voltooien',
    completeBody: 'We hebben nog een paar gegevens van je nodig',
    firstName: 'Voornaam',
    lastName: 'Achternaam',
    phone: 'Mobielnummer',
    countryCode: 'Landcode {{code}}',
    chooseCountry: 'Kies je land',
    clear: 'Wis',
    passwordHint: 'Minstens 8 tekens',
    resetTitle: 'Nieuw wachtwoord',
    resetBody: 'Kies een nieuw wachtwoord voor',
    savePassword: 'Wachtwoord opslaan',
    errors: {
      required: 'Dit veld is verplicht',
      invalidEmail: 'Vul een geldig e-mailadres in.',
      invalidCredentials: 'Dit wachtwoord klopt niet.',
      invalidCode: 'Deze code klopt niet of is verlopen.',
      rateLimited: 'Even geduld. Probeer het over een minuutje opnieuw.',
      passwordTooShort: 'Kies een wachtwoord van minstens 8 tekens.',
      weakPassword: 'Kies een sterker wachtwoord.',
      samePassword: 'Kies een wachtwoord dat verschilt van je huidige.',
      invalidPhone: 'Vul een geldig mobielnummer in.',
      identityInUse: 'Dit account is al gekoppeld aan een ander Gleami-account.',
      linkingDisabled: 'Accounts koppelen is nog niet ingeschakeld.',
      socialUnavailable: 'Inloggen met {{provider}} is niet beschikbaar in deze build.',
      network: 'Geen verbinding. Controleer je internet en probeer opnieuw.',
      generic: 'Er ging iets mis. Probeer het opnieuw.',
    },
  },
  support: {
    title: 'Hulp vragen',
    body: 'We helpen je graag verder. Ons team antwoordt meestal binnen één werkdag.',
    email: 'Mail ons',
    emailDetail: 'support@gleami.be',
    faq: 'Veelgestelde vragen',
    faqDetail: 'Boeken, annuleren en je account',
    booking: 'Vraag over een afspraak',
    bookingDetail: 'Neem contact op met de salon zelf',
    soon: 'Deze pagina is nog in opbouw. Binnenkort vind je hier ons volledige helpcentrum.',
  },
  legal: {
    title: 'Juridisch',
    terms: 'Gebruiksvoorwaarden',
    privacy: 'Privacybeleid',
    company: 'Bedrijfsgegevens',
    soon: 'Deze tekst wordt momenteel opgesteld. Hij verschijnt hier voor de lancering.',
    contact: 'Vragen? Mail ons op support@gleami.be.',
  },
  account: {
    linkedTitle: 'Gekoppelde accounts',
    linkedBody: 'Log sneller in met Apple of Google. Je account, favorieten en afspraken blijven hetzelfde.',
    emailPassword: 'E-mail en wachtwoord',
    linked: 'Gekoppeld',
    notLinked: 'Niet gekoppeld',
    link: 'Koppelen',
    unlink: 'Ontkoppelen',
    unlinkTitle: '{{provider}} ontkoppelen?',
    unlinkBody: 'Je kunt daarna niet meer inloggen met {{provider}}.',
    lastMethod: 'Je hebt minstens één inlogmethode nodig.',
    linkedToast: '{{provider}} is gekoppeld',
  },
  salon: {
    book: 'Boek',
    bookNow: 'Nu boeken',
    services: 'Diensten',
    servicesAvailable: '{{count}} diensten beschikbaar',
    serviceAvailable: '1 dienst beschikbaar',
    tabs: {
      photos: "Foto's",
      about: 'Over',
      services: 'Diensten',
      team: 'Team',
    },
    about: 'Over',
    showMore: 'Meer tonen',
    showLess: 'Minder tonen',
    share: 'Delen',
    shareMessage: 'Bekijk {{name}} op Gleami: {{url}}',
    directions: 'Route naar {{name}}',
    likes: '{{count}} likes',
    emptyServices: 'Deze salon heeft nog geen diensten online.',
    minutes: '{{count}} min',
    notFound: 'Deze salon bestaat niet.',
  },
  states: {
    loading: 'Laden',
    errorTitle: 'Er ging iets mis',
    errorBody: 'Probeer het opnieuw.',
    offlineTitle: 'Je bent offline',
    offlineBody: 'Controleer je verbinding. Wat we al geladen hebben, blijft zichtbaar.',
  },
  booking: {
    title: 'Boeken',
    close: 'Sluiten',
    selectServices: 'Selecteer services',
    selectTime: 'Datum en tijd',
    yourDetails: 'Jouw gegevens',
    reviewTitle: 'Controleer je boeking',
    editDetails: 'Gegevens wijzigen',
    completeDetails: 'Vul je profiel aan',
    addNote: 'Opmerking toevoegen',
    editNote: 'Opmerking wijzigen',
    saveNote: 'Opslaan',
    noteBody: 'Wil je iets laten weten aan de salon?',
    signedOutDetails: 'Log in of maak een account om je boeking te bevestigen.',
    recommended: 'Aanbevolen',
    allCategories: 'Alle categorieën',
    categoryOne: '1 service',
    categoryMany: '{{count}} services',
    categorySelected: '{{selected}} gekozen',
    continue: 'Doorgaan',
    confirm: 'Bevestigen',
    done: 'Klaar',
    total: 'Totaal',
    cartOne: '1 item · {{minutes}} min',
    cartMany: '{{count}} items · {{minutes}} min',
    pickOne: 'Kies minstens één service',
    pickTime: 'Kies een tijdstip',
    noTimes: 'Geen vrije tijden op deze dag. Probeer een andere dag.',
    withStaff: 'Bij {{name}}',
    firstName: 'Voornaam',
    lastName: 'Achternaam',
    phone: 'Telefoon',
    email: 'E-mail',
    notes: 'Opmerking voor de salon',
    notesHint: 'Optioneel',
    signInTitle: 'Log in om te boeken',
    signInBody: 'Zo weet de salon wie er komt en vind je je afspraak later terug.',
    signIn: 'Inloggen',
    signInFirst: 'Log in om te bevestigen',
    confirmedTitle: 'Je afspraak staat vast',
    confirmedBody: 'De salon heeft je boeking ontvangen. Je krijgt een bevestiging per e-mail.',
    errors: {
      slotTaken: 'Dit tijdstip is net bezet. Kies een ander moment.',
      nameRequired: 'Vul je voor- en achternaam in.',
      phoneRequired: 'Vul je telefoonnummer in, zodat de salon je kan bereiken.',
      generic: 'Je afspraak kon niet worden gemaakt. Probeer het opnieuw.',
    },
  },
};

export type Dictionary = typeof nl;

export const MARKETPLACE_LOCALES = ['nl', 'fr', 'de', 'en', 'pt'] as const;
export type MarketplaceLocale = (typeof MARKETPLACE_LOCALES)[number];

export const LANGUAGE_LABELS: Record<MarketplaceLocale, string> = {
  nl: 'Nederlands',
  fr: 'Français',
  de: 'Deutsch',
  en: 'English',
  pt: 'Português',
};

export const dictionaries: Record<MarketplaceLocale, Dictionary> = {
  nl,
  fr: fr as Dictionary,
  de: de as Dictionary,
  en: en as Dictionary,
  pt: pt as Dictionary,
};

let activeLocale: MarketplaceLocale = 'nl';
const listeners = new Set<() => void>();

export function marketplaceLocale(value: string | null | undefined): MarketplaceLocale {
  const code = (value ?? '').trim().toLowerCase().slice(0, 2);
  return (MARKETPLACE_LOCALES as readonly string[]).includes(code) ? (code as MarketplaceLocale) : 'nl';
}

export function getMarketplaceLocale(): MarketplaceLocale {
  return activeLocale;
}

export function setMarketplaceLocale(value: string | null | undefined): void {
  const next = marketplaceLocale(value);
  if (next === activeLocale) return;
  activeLocale = next;
  for (const listener of listeners) listener();
}

export function useMarketplaceLocale(): MarketplaceLocale {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getMarketplaceLocale,
    getMarketplaceLocale,
  );
}

function walk(catalog: Dictionary, path: string): string | null {
  const parts = path.split('.');
  let node: unknown = catalog;
  for (const part of parts) {
    if (typeof node !== 'object' || node === null || !(part in node)) return null;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : null;
}

function lookup(path: string): string {
  return walk(dictionaries[activeLocale], path) ?? walk(dictionaries.nl, path) ?? path;
}

export function t(path: string, vars?: Record<string, string | number>): string {
  let value = lookup(path);
  if (vars) {
    for (const [key, replacement] of Object.entries(vars)) {
      value = value.replaceAll(`{{${key}}}`, String(replacement));
    }
  }
  return value;
}
