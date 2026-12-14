// Online ohne Login: alle sind in derselben Lobby.
// Jeder Tab bekommt im Hintergrund eine anonyme Firebase-Kennung und schreibt nur
// seinen eigenen Eintrag unter /spieler/<uid>.
(() => {
  // Spielstand und Name bleiben im Browser gespeichert
  const lager = (art) => ({
    get: (k) => { try { return window[art].getItem(k); } catch { return null; } },
    set: (k, v) => { try { window[art].setItem(k, v); } catch {} },
  });
  const dauer = lager("localStorage");
  const tab = lager("sessionStorage"); // pro Tab eine eigene Kennung

  window.owSpeicher = {
    lesen: (k) => dauer.get(k) || "",
    schreiben: (k, v) => dauer.set(k, v),
  };

  let nummer = dauer.get("ow_nummer");
  if (!nummer) {
    nummer = String(1000 + Math.floor(Math.random() * 9000));
    dauer.set("ow_nummer", nummer);
  }
  const wunsch = (new URLSearchParams(location.search).get("name") || "").trim().slice(0, 20);
  const name = wunsch || "Spieler " + nummer;

  let config, uid, token, gestartet = false, verbunden = false, unterwegs = false, quelle;
  let spieler = {};
  const zuletzt = {};

  const url = (pfad) => `${config.databaseURL.replace(/\/$/, "")}/${pfad}.json?auth=${token}`;

  async function anmelden() {
    const merke = tab.get("ow_refresh");
    if (merke) {
      const r = await fetch(`https://securetoken.googleapis.com/v1/token?key=${config.apiKey}`, {
        method: "POST",
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: merke }),
      });
      if (r.ok) {
        const v = await r.json();
        uid = v.user_id; token = v.id_token; tab.set("ow_refresh", v.refresh_token);
        return;
      }
    }
    const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${config.apiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ returnSecureToken: true }),
    });
    if (!r.ok) throw new Error("Anmeldung " + r.status);
    const v = await r.json();
    uid = v.localId; token = v.idToken; tab.set("ow_refresh", v.refreshToken);
  }

  function einarbeiten(pfad, daten, patch) {
    const teile = pfad.split("/").filter(Boolean);
    const jetzt = Date.now();
    if (teile.length === 0) {
      if (!patch) spieler = {};
      for (const [k, v] of Object.entries(daten || {})) {
        spieler[k] = patch ? { ...spieler[k], ...v } : v;
        // alte Einträge vom letzten Mal gleich aussortieren
        if (!(v && typeof v.t === "number" && jetzt - v.t > 60000)) zuletzt[k] = jetzt;
      }
      return;
    }
    const k = teile[0];
    zuletzt[k] = jetzt;
    if (teile.length === 1) {
      if (daten === null) delete spieler[k];
      else spieler[k] = patch ? { ...spieler[k], ...daten } : daten;
    } else {
      spieler[k] = { ...spieler[k], [teile[1]]: daten };
    }
  }

  function hoeren() {
    quelle?.close();
    quelle = new EventSource(url("spieler"));
    quelle.onopen = () => { verbunden = true; };
    quelle.onerror = () => {
      verbunden = false;
      if (quelle.readyState === EventSource.CLOSED) setTimeout(hoeren, 3000);
    };
    for (const art of ["put", "patch"]) {
      quelle.addEventListener(art, (e) => {
        const v = JSON.parse(e.data);
        einarbeiten(v.path, v.data, art === "patch");
      });
    }
    quelle.addEventListener("auth_revoked", () => anmelden().then(hoeren));
  }

  async function starten() {
    try {
      config = await (await fetch("assets/online.json", { cache: "no-store" })).json();
      await anmelden();
      hoeren();
      // Das Token gilt eine Stunde
      setInterval(() => anmelden().then(hoeren).catch(() => {}), 45 * 60 * 1000);
    } catch (e) {
      console.warn("Online nicht erreichbar, neuer Versuch gleich.", e);
      setTimeout(starten, 5000);
    }
  }

  addEventListener("pagehide", () => {
    if (token) fetch(url("spieler/" + uid), { method: "DELETE", keepalive: true });
  });

  window.owNetz = {
    start() {
      if (gestartet) return;
      gestartet = true;
      starten();
    },
    senden(text) {
      if (!token || unterwegs) return;
      unterwegs = true;
      const z = JSON.parse(text);
      z.name = name;
      z.t = { ".sv": "timestamp" };
      fetch(url("spieler/" + uid), { method: "PUT", body: JSON.stringify(z) })
        .catch(() => {})
        .finally(() => { unterwegs = false; });
    },
    // nur andere Spieler, die sich in den letzten 15 Sekunden gemeldet haben
    lesen() {
      const jetzt = Date.now();
      const andere = {};
      for (const [k, v] of Object.entries(spieler)) {
        if (k !== uid && v && jetzt - (zuletzt[k] || 0) < 15000) andere[k] = v;
      }
      return JSON.stringify({ verbunden, spieler: andere });
    },
    linkKopieren() {
      navigator.clipboard?.writeText(location.origin + location.pathname).catch(() => {});
    },
  };
})();
