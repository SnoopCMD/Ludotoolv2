"use client";
import { useEffect, useSyncExternalStore } from "react";

/**
 * Tout ce qui concerne LudoTool « installé » sur l'écran d'accueil :
 *  - enregistre le service worker (public/sw.js) ;
 *  - marque <html data-standalone> quand l'app tourne en plein écran,
 *    pour les quelques réglages CSS propres à ce mode ;
 *  - garde l'invitation d'installation d'Android/Chrome (beforeinstallprompt)
 *    pour qu'un bouton « Installer l'app » puisse la déclencher plus tard.
 */

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

let invitation: BeforeInstallPromptEvent | null = null;
const abonnes = new Set<() => void>();
const prevenir = () => abonnes.forEach(f => f());

function estStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(display-mode: standalone)").matches
    || window.matchMedia("(display-mode: minimal-ui)").matches
    // Safari iOS n'implémente pas display-mode pour les apps d'écran d'accueil.
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function estIOS(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  // iPadOS se présente comme un Mac : on le reconnaît à l'écran tactile.
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

type EtatInstallation = { standalone: boolean; peutInstaller: boolean; ios: boolean };
const ETAT_SERVEUR: EtatInstallation = { standalone: false, peutInstaller: false, ios: false };
let etatCourant: EtatInstallation = ETAT_SERVEUR;

function lireEtat(): EtatInstallation {
  const suivant = { standalone: estStandalone(), peutInstaller: invitation !== null, ios: estIOS() };
  if (suivant.standalone !== etatCourant.standalone || suivant.peutInstaller !== etatCourant.peutInstaller || suivant.ios !== etatCourant.ios) {
    etatCourant = suivant;
  }
  return etatCourant;
}

function abonner(f: () => void) {
  abonnes.add(f);
  return () => { abonnes.delete(f); };
}

/** État d'installation, et de quoi lancer l'installation quand le navigateur le permet. */
export function useInstallation() {
  const etat = useSyncExternalStore(abonner, lireEtat, () => ETAT_SERVEUR);
  const installer = async () => {
    if (!invitation) return false;
    const evt = invitation;
    invitation = null;
    prevenir();
    await evt.prompt();
    const { outcome } = await evt.userChoice;
    return outcome === "accepted";
  };
  return { ...etat, installer };
}

export default function AppInstallee() {
  useEffect(() => {
    const appliquer = () => {
      document.documentElement.toggleAttribute("data-standalone", estStandalone());
      prevenir();
    };
    appliquer();
    const mql = window.matchMedia("(display-mode: standalone)");
    mql.addEventListener("change", appliquer);

    const surInvitation = (e: Event) => {
      // On garde l'invitation pour notre propre bouton au lieu de la
      // mini-barre automatique de Chrome.
      e.preventDefault();
      invitation = e as BeforeInstallPromptEvent;
      prevenir();
    };
    const surInstallee = () => { invitation = null; appliquer(); };
    window.addEventListener("beforeinstallprompt", surInvitation);
    window.addEventListener("appinstalled", surInstallee);

    // En développement, un SW qui garde les fichiers de build gênerait le
    // rechargement à chaud : on ne l'enregistre qu'en production.
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => { /* app utilisable sans */ });
    }

    return () => {
      mql.removeEventListener("change", appliquer);
      window.removeEventListener("beforeinstallprompt", surInvitation);
      window.removeEventListener("appinstalled", surInstallee);
    };
  }, []);
  return null;
}
