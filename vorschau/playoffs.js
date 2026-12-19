/* Football Brain: Playoff-Bild (Stand 18.12.2026).
   Aus dem Spielplan mit Ergebnissen (wiki-spielplan.json) und der Teamliste (wiki-teams.json) rechnet diese Datei im Browser
   die Setzliste jeder Conference aus: vier Divisionssieger, drei Wildcards und die nächsten Teams dahinter.
   Gleiche Bilanzen entscheidet sie nach den Gleichstandsregeln der NFL (Reihenfolge der Schritte: siehe LISTEN weiter unten).
   Es gibt kein Konto, keinen Server und kein Nachladen von fremden Adressen: Die Daten kommen aus den beiden Dateien der App.
   Dieselbe Datei stellt den Rechner auch dem Selbsttest bereit (window.PlayoffRechner, siehe pruefen-playoffs.html). */
(function () {
  "use strict";

  var DATEIEN = { spielplan: "wiki-spielplan.json", teams: "wiki-teams.json" };
  var EPS = 1e-9;          // Rechentoleranz beim Vergleich von Quoten
  var WILDCARDS = 3;       // Wildcard-Plätze je Conference (7 Teams kommen weiter: 4 Divisionssieger und 3 Wildcards)
  var KNAPP = 1;           // So viele Spiele Abstand zum Playoff-Strich heißen „knapp“
  var TAGE_VERALTET = 4;   // So viele Tage nach dem Spieltag darf ein Ergebnis fehlen, bevor die Seite darauf hinweist

  // So heißen die Schritte eines Gleichstands auf der Seite.
  var SCHRITT_TEXT = {
    direkt: "direkter Vergleich",
    sweep: "direkter Vergleich",
    division: "Bilanz in der Division",
    gemeinsam: "Bilanz gegen gemeinsame Gegner",
    konferenz: "Bilanz in der Conference",
    sov: "Stärke der besiegten Gegner",
    sos: "Stärke des Spielplans",
    rangKonf: "Punkte-Ranking in der Conference",
    rangLiga: "Punkte-Ranking in der Liga",
    nettoGemeinsam: "Punktedifferenz gegen gemeinsame Gegner",
    nettoKonf: "Punktedifferenz in der Conference",
    nettoAlle: "Punktedifferenz in allen Spielen"
  };

  // Die Reihenfolge der Schritte nach den Gleichstandsregeln der NFL. Nicht berechenbar aus den Spielständen sind die Nettotouchdowns
  // und der Münzwurf: Bleibt ein Gleichstand bis dahin offen, sagt die Seite das ausdrücklich.
  var LISTEN = {
    // Zwei oder mehr Teams derselben Division. Bei mehr als zwei zählt der direkte Vergleich aller Beteiligten untereinander.
    division: ["direkt", "division", "gemeinsam", "konferenz", "sov", "sos", "rangKonf", "rangLiga", "nettoGemeinsam", "nettoAlle"],
    // Zwei Teams aus verschiedenen Divisionen (Wildcard-Rennen und Setzung der Divisionssieger untereinander).
    wildcard2: ["direkt", "konferenz", "gemeinsam", "sov", "sos", "rangKonf", "rangLiga", "nettoKonf", "nettoAlle"],
    // Drei oder mehr Teams aus verschiedenen Divisionen: erst zählt nur ein Sieg (oder eine Niederlage) gegen alle anderen.
    wildcardMehr: ["sweep", "konferenz", "gemeinsam", "sov", "sos", "rangKonf", "rangLiga", "nettoKonf", "nettoAlle"]
  };

  // ======================================================================
  // Rechner: Bilanzen
  // ======================================================================

  function neuesTeam(t) {
    return {
      kuerzel: t.kuerzel,
      name: t.name || t.kuerzel,
      kurzname: t.kurzname || t.name || t.kuerzel,
      conference: t.conference,
      division: t.division,
      s: 0, n: 0, u: 0, pf: 0, pa: 0,
      geplant: 0,
      spiele: [],
      quote: 0,
      rangKonf: 0,
      rangLiga: 0,
      platz: 0,
      art: "",
      abstand: null,
      abstandPlatz: 0,
      hinweise: [],
      offen: false
    };
  }

  // Trägt ein gespieltes Spiel aus der Sicht von Team a ein (pf: eigene Punkte, pa: Punkte des Gegners).
  function eintragen(a, b, pf, pa) {
    var res = pf > pa ? 1 : (pf < pa ? 0 : 0.5);
    a.spiele.push({ gegner: b, pf: pf, pa: pa, res: res });
    a.pf += pf;
    a.pa += pa;
    if (res === 1) { a.s += 1; } else if (res === 0) { a.n += 1; } else { a.u += 1; }
  }

  function quoteSetzen(t) {
    var g = t.s + t.n + t.u;
    t.quote = g > 0 ? (t.s + t.u / 2) / g : 0;
  }

  // Rang in den erzielten Punkten (1 = die meisten) plus Rang in den kassierten Punkten (1 = die wenigsten). Kleinere Summe ist besser.
  function raengeSetzen(gruppe, feld) {
    gruppe.forEach(function (t) {
      var besserPf = 0;
      var besserPa = 0;
      gruppe.forEach(function (x) {
        if (x.pf > t.pf) { besserPf += 1; }
        if (x.pa < t.pa) { besserPa += 1; }
      });
      t[feld] = besserPf + besserPa + 2;
    });
  }

  // Liest alle Spiele und baut für jedes Team Bilanz, Punkte, Spielliste und die Ränge für den Gleichstand auf.
  function statistikAufbauen(spiele, teamListe) {
    var nachKuerzel = {};
    var alle = [];
    teamListe.forEach(function (t) {
      var x = neuesTeam(t);
      nachKuerzel[x.kuerzel] = x;
      alle.push(x);
    });
    var stand = { gespielt: 0, gesamt: 0, unbekannt: 0, letztesDatum: "", wochen: {}, letzteWoche: 0, wocheKomplett: false, wocheGespielt: 0, wocheGesamt: 0 };
    spiele.forEach(function (sp) {
      var g = nachKuerzel[sp.gast];
      var h = nachKuerzel[sp.heim];
      if (!g || !h) {
        stand.unbekannt += 1;
        return;
      }
      stand.gesamt += 1;
      g.geplant += 1;
      h.geplant += 1;
      var w = stand.wochen[sp.woche];
      if (!w) {
        w = { gesamt: 0, gespielt: 0 };
        stand.wochen[sp.woche] = w;
      }
      w.gesamt += 1;
      if (typeof sp.gastPunkte === "number" && typeof sp.heimPunkte === "number") {
        stand.gespielt += 1;
        w.gespielt += 1;
        if (sp.datum && sp.datum > stand.letztesDatum) { stand.letztesDatum = sp.datum; }
        eintragen(g, h, sp.gastPunkte, sp.heimPunkte);
        eintragen(h, g, sp.heimPunkte, sp.gastPunkte);
      }
    });
    Object.keys(stand.wochen).forEach(function (k) {
      var nr = Number(k);
      if (stand.wochen[k].gespielt > 0 && nr > stand.letzteWoche) { stand.letzteWoche = nr; }
    });
    if (stand.letzteWoche > 0) {
      var lw = stand.wochen[stand.letzteWoche];
      stand.wocheGespielt = lw.gespielt;
      stand.wocheGesamt = lw.gesamt;
      stand.wocheKomplett = lw.gespielt === lw.gesamt;
    }
    alle.forEach(quoteSetzen);
    var konferenzen = [];
    alle.forEach(function (t) {
      if (konferenzen.indexOf(t.conference) === -1) { konferenzen.push(t.conference); }
    });
    raengeSetzen(alle, "rangLiga");
    konferenzen.forEach(function (cn) {
      raengeSetzen(alle.filter(function (t) { return t.conference === cn; }), "rangKonf");
    });
    return { alle: alle, nachKuerzel: nachKuerzel, konferenzen: konferenzen, stand: stand };
  }

  // ======================================================================
  // Rechner: die einzelnen Schritte eines Gleichstands
  // Jeder Schritt liefert für die Teams der Menge je eine Zahl (größer ist besser) oder null, wenn er nicht anwendbar ist.
  // ======================================================================

  function prozentWert(liste) {
    if (liste.length === 0) { return 0; }
    var summe = 0;
    liste.forEach(function (x) { summe += x.res; });
    return summe / liste.length;
  }

  function netto(liste) {
    var summe = 0;
    liste.forEach(function (x) { summe += x.pf - x.pa; });
    return summe;
  }

  function inDivision(t) {
    return function (x) { return x.gegner.conference === t.conference && x.gegner.division === t.division; };
  }

  function inKonferenz(t) {
    return function (x) { return x.gegner.conference === t.conference; };
  }

  // Alle Spiele von Team t gegen Teams aus der Menge.
  function gegenMenge(t, menge) {
    return t.spiele.filter(function (x) { return menge.indexOf(x.gegner) !== -1; });
  }

  // Direkter Vergleich: Siegquote in den Spielen der Beteiligten untereinander. Nicht anwendbar, wenn ein Team gar nicht gegen die anderen gespielt hat.
  function werteDirekt(k) {
    var listen = k.map(function (t) { return gegenMenge(t, k); });
    for (var i = 0; i < listen.length; i++) {
      if (listen[i].length === 0) { return null; }
    }
    return listen.map(prozentWert);
  }

  // Bei drei oder mehr Teams aus verschiedenen Divisionen zählt nur: ein Team hat gegen jedes andere gewonnen (oder gegen jedes andere verloren).
  function werteSweep(k) {
    var sieger = -1;
    var verlierer = -1;
    for (var i = 0; i < k.length; i++) {
      var alleSiege = true;
      var alleNiederlagen = true;
      for (var j = 0; j < k.length; j++) {
        if (i === j) { continue; }
        var l = gegenMenge(k[i], [k[j]]);
        if (l.length === 0) {
          alleSiege = false;
          alleNiederlagen = false;
          break;
        }
        for (var m = 0; m < l.length; m++) {
          if (l[m].res !== 1) { alleSiege = false; }
          if (l[m].res !== 0) { alleNiederlagen = false; }
        }
      }
      if (alleSiege) { sieger = i; } else if (alleNiederlagen) { verlierer = i; }
    }
    if (sieger >= 0) {
      return k.map(function (t, idx) { return idx === sieger ? 1 : 0; });
    }
    if (verlierer >= 0) {
      return k.map(function (t, idx) { return idx === verlierer ? 0 : 1; });
    }
    return null;
  }

  // Gegner, gegen die alle Teams der Menge mindestens einmal gespielt haben.
  function gemeinsameGegner(k) {
    var gemeinsam = null;
    k.forEach(function (t) {
      var eigene = [];
      t.spiele.forEach(function (x) {
        if (eigene.indexOf(x.gegner) === -1) { eigene.push(x.gegner); }
      });
      gemeinsam = gemeinsam === null ? eigene : gemeinsam.filter(function (g) { return eigene.indexOf(g) !== -1; });
    });
    return gemeinsam || [];
  }

  // Bilanz (oder Punktedifferenz) in den Spielen gegen gemeinsame Gegner. minimum: so viele solcher Spiele braucht jedes Team mindestens.
  function werteGemeinsam(k, minimum, alsNetto) {
    var g = gemeinsameGegner(k);
    var listen = k.map(function (t) {
      return t.spiele.filter(function (x) { return g.indexOf(x.gegner) !== -1; });
    });
    for (var i = 0; i < listen.length; i++) {
      if (listen[i].length < minimum) { return null; }
    }
    return listen.map(function (l) { return alsNetto ? netto(l) : prozentWert(l); });
  }

  // Stärke der Gegner: gemeinsame Siegquote aller Gegner (nur der besiegten, wenn nurSiege gesetzt ist). Die Quoten der Gegner gelten für die ganze Saison.
  function werteStaerke(k, nurSiege) {
    return k.map(function (t) {
      var gewonnen = 0;
      var gespielt = 0;
      t.spiele.forEach(function (x) {
        if (nurSiege && x.res !== 1) { return; }
        gewonnen += x.gegner.s + x.gegner.u / 2;
        gespielt += x.gegner.s + x.gegner.n + x.gegner.u;
      });
      return gespielt > 0 ? gewonnen / gespielt : 0;
    });
  }

  function werteSchritt(name, k, modus) {
    switch (name) {
      case "direkt": return werteDirekt(k);
      case "sweep": return werteSweep(k);
      case "division": return k.map(function (t) { return prozentWert(t.spiele.filter(inDivision(t))); });
      case "gemeinsam": return werteGemeinsam(k, modus === "division" ? 1 : 4, false);
      case "konferenz": return k.map(function (t) { return prozentWert(t.spiele.filter(inKonferenz(t))); });
      case "sov": return werteStaerke(k, true);
      case "sos": return werteStaerke(k, false);
      case "rangKonf": return k.map(function (t) { return -t.rangKonf; });
      case "rangLiga": return k.map(function (t) { return -t.rangLiga; });
      case "nettoGemeinsam": return werteGemeinsam(k, 1, true);
      case "nettoKonf": return k.map(function (t) { return netto(t.spiele.filter(inKonferenz(t))); });
      case "nettoAlle": return k.map(function (t) { return t.pf - t.pa; });
    }
    return null;
  }

  function listeFuer(modus, anzahl) {
    if (modus === "division") { return LISTEN.division; }
    return anzahl === 2 ? LISTEN.wildcard2 : LISTEN.wildcardMehr;
  }

  function nachName(a, b) {
    return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
  }

  // Bestimmt aus Teams mit gleicher Bilanz das beste. Schritt für Schritt scheiden die schlechteren aus. Bleiben nur noch zwei übrig,
  // beginnt die Liste für zwei Teams von vorn. Liefert das Team, den letzten entscheidenden Schritt und die Teams, die dabei ausgeschieden sind.
  // Bleibt nach allen berechenbaren Schritten mehr als ein Team übrig, ist der Gleichstand offen (offen: true; das Team ist dann nur vorläufig vorn).
  function bestenWaehlen(menge, modus) {
    var rest = menge.slice();
    var liste = listeFuer(modus, rest.length);
    var i = 0;
    var schritt = null;
    var gegen = [];
    while (rest.length > 1 && i < liste.length) {
      var name = liste[i];
      i += 1;
      var werte = werteSchritt(name, rest, modus);
      if (!werte) { continue; }
      var max = werte[0];
      for (var a = 1; a < werte.length; a++) {
        if (werte[a] > max) { max = werte[a]; }
      }
      var bleibt = [];
      var faellt = [];
      for (var b = 0; b < rest.length; b++) {
        if (werte[b] > max - EPS) { bleibt.push(rest[b]); } else { faellt.push(rest[b]); }
      }
      if (faellt.length === 0) { continue; }
      var vorher = rest.length;
      rest = bleibt;
      schritt = name;
      gegen = faellt;
      if (rest.length === 2 && vorher > 2) {
        liste = listeFuer(modus, 2);
        i = 0;
      }
    }
    var offen = rest.length > 1;
    if (offen) {
      rest.sort(nachName);
      gegen = rest.slice(1);
      schritt = null;
    }
    return { team: rest[0], schritt: schritt, gegen: gegen, offen: offen };
  }

  // Wildcard-Rennen: Zuerst darf aus jeder Division nur das bestplatzierte Team der Gruppe teilnehmen (Division-Regeln),
  // dann entscheiden die Wildcard-Regeln unter den Teams verschiedener Divisionen.
  function besterWildcard(pool) {
    var proDivision = {};
    var reihenfolge = [];
    pool.forEach(function (t) {
      if (!proDivision[t.division]) {
        proDivision[t.division] = [];
        reihenfolge.push(t.division);
      }
      proDivision[t.division].push(t);
    });
    var kandidaten = [];
    var vorstufen = [];
    reihenfolge.forEach(function (d) {
      var m = proDivision[d];
      if (m.length === 1) {
        kandidaten.push(m[0]);
        return;
      }
      var w = bestenWaehlen(m, "division");
      kandidaten.push(w.team);
      vorstufen.push(w);
    });
    if (kandidaten.length === 1) {
      return { team: kandidaten[0], schritt: null, gegen: [], offen: false, vorstufen: vorstufen };
    }
    var w2 = bestenWaehlen(kandidaten, "wildcard");
    w2.vorstufen = vorstufen;
    return w2;
  }

  // ======================================================================
  // Rechner: Reihenfolge, Hinweise, Setzliste
  // ======================================================================

  function notiz(t, text) {
    if (t.hinweise.indexOf(text) === -1) { t.hinweise.push(text); }
  }

  function namenListe(teams) {
    var n = teams.map(function (t) { return t.kurzname; });
    if (n.length === 1) { return n[0]; }
    return n.slice(0, -1).join(", den ") + " und den " + n[n.length - 1];
  }

  // Schreibt auf, warum ein Team vor anderen mit gleicher Bilanz steht (und die anderen dahinter).
  function hinweiseSetzen(w) {
    (w.vorstufen || []).forEach(hinweiseSetzen);
    if (!w.gegen || w.gegen.length === 0) { return; }
    if (w.offen) {
      var gruppe = [w.team].concat(w.gegen);
      gruppe.forEach(function (t) {
        var andere = gruppe.filter(function (x) { return x !== t; });
        t.offen = true;
        notiz(t, "Gleichauf mit den " + namenListe(andere) + ": nur über Nettotouchdowns oder Münzwurf zu klären");
      });
      return;
    }
    var text = SCHRITT_TEXT[w.schritt];
    notiz(w.team, "Vor den " + namenListe(w.gegen) + " (gleiche Bilanz): " + text);
    w.gegen.forEach(function (g) {
      notiz(g, "Hinter den " + w.team.kurzname + " (gleiche Bilanz): " + text);
    });
  }

  // Ordnet Teams mit gleicher Bilanz: immer das beste heraussuchen, den Rest noch einmal von vorn.
  function ordneGruppe(gruppe, modus) {
    var rest = gruppe.slice();
    var reihe = [];
    while (rest.length > 1) {
      var w = modus === "wildcard" ? besterWildcard(rest) : bestenWaehlen(rest, "division");
      hinweiseSetzen(w);
      reihe.push(w.team);
      rest = rest.filter(function (x) { return x !== w.team; });
    }
    if (rest.length === 1) { reihe.push(rest[0]); }
    return reihe;
  }

  // Ordnet Teams nach der Siegquote; wo die Quote gleich ist, entscheiden die Gleichstandsregeln.
  // modus "division": alle Teams gehören zu einer Division. modus "wildcard": Teams aus mehreren Divisionen einer Conference.
  function ordnePool(teams, modus) {
    var sortiert = teams.slice().sort(function (a, b) {
      if (Math.abs(b.quote - a.quote) > EPS) { return b.quote - a.quote; }
      return a.kuerzel < b.kuerzel ? -1 : (a.kuerzel > b.kuerzel ? 1 : 0);
    });
    var reihe = [];
    var i = 0;
    while (i < sortiert.length) {
      var j = i + 1;
      while (j < sortiert.length && Math.abs(sortiert[j].quote - sortiert[i].quote) < EPS) { j += 1; }
      reihe = reihe.concat(ordneGruppe(sortiert.slice(i, j), modus));
      i = j;
    }
    return reihe;
  }

  // Wie viele Spiele a vor b liegt (negativ: dahinter). Ein Unentschieden zählt als halber Sieg und halbe Niederlage.
  function spieleDifferenz(a, b) {
    var wa = a.s + a.u / 2;
    var la = a.n + a.u / 2;
    var wb = b.s + b.u / 2;
    var lb = b.n + b.u / 2;
    return ((wa - wb) + (lb - la)) / 2;
  }

  function conferenceBauen(name, alle, wildcards) {
    var teams = alle.filter(function (t) { return t.conference === name; });
    var divNamen = [];
    teams.forEach(function (t) {
      if (divNamen.indexOf(t.division) === -1) { divNamen.push(t.division); }
    });
    var divisionen = divNamen.map(function (dn) {
      var mitglieder = teams.filter(function (t) { return t.division === dn; });
      return { name: dn, teams: ordnePool(mitglieder, "division") };
    });
    var sieger = divisionen.map(function (d) { return d.teams[0]; });
    var siegerReihe = ordnePool(sieger, "wildcard");
    var uebrige = teams.filter(function (t) { return sieger.indexOf(t) === -1; });
    var uebrigeReihe = ordnePool(uebrige, "wildcard");
    var setzliste = siegerReihe.concat(uebrigeReihe.slice(0, wildcards));
    var draussen = uebrigeReihe.slice(wildcards);
    setzliste.forEach(function (t, i) {
      t.platz = i + 1;
      t.art = i < siegerReihe.length ? "division" : "wildcard";
    });
    draussen.forEach(function (t, i) {
      t.platz = setzliste.length + i + 1;
      t.art = "draussen";
    });
    // Abstand zum Playoff-Strich: Die Wildcards zum besten Team draußen, die Teams draußen zum letzten Wildcard-Platz.
    var letzter = setzliste[setzliste.length - 1];
    var erster = draussen[0];
    setzliste.forEach(function (t) {
      if (t.art === "wildcard" && erster) {
        t.abstand = spieleDifferenz(t, erster);
        t.abstandPlatz = erster.platz;
      }
    });
    draussen.forEach(function (t) {
      if (letzter) {
        t.abstand = spieleDifferenz(letzter, t);
        t.abstandPlatz = letzter.platz;
      }
    });
    return { name: name, divisionen: divisionen, setzliste: setzliste, draussen: draussen, alle: setzliste.concat(draussen) };
  }

  // Hauptfunktion: spiele wie in wiki-spielplan.json, teamListe wie in wiki-teams.json (Feld teams).
  function berechnen(spiele, teamListe, optionen) {
    var opt = optionen || {};
    var wildcards = opt.wildcards > 0 ? opt.wildcards : WILDCARDS;
    var s = statistikAufbauen(spiele, teamListe);
    var conferences = s.konferenzen.map(function (cn) {
      return conferenceBauen(cn, s.alle, wildcards);
    });
    var warnungen = [];
    if (s.stand.unbekannt > 0) {
      warnungen.push(s.stand.unbekannt + " Spiele passen zu keinem Team der Teamliste und fehlen in der Rechnung.");
    }
    return { conferences: conferences, teams: s.alle, stand: s.stand, warnungen: warnungen };
  }

  window.PlayoffRechner = {
    berechnen: berechnen,
    statistikAufbauen: statistikAufbauen,
    ordnePool: ordnePool,
    bestenWaehlen: bestenWaehlen,
    spieleDifferenz: spieleDifferenz,
    SCHRITT_TEXT: SCHRITT_TEXT,
    LISTEN: LISTEN
  };

  // ======================================================================
  // Anzeige (läuft nur auf der Seite playoffs.html)
  // ======================================================================

  function el(tag, opt, kinder) {
    var e = document.createElement(tag);
    var o = opt || {};
    if (o.klasse) { e.className = o.klasse; }
    if (o.text !== undefined) { e.textContent = o.text; }
    if (o.attr) {
      Object.keys(o.attr).forEach(function (k) { e.setAttribute(k, o.attr[k]); });
    }
    (kinder || []).forEach(function (c) {
      if (c) { e.appendChild(c); }
    });
    return e;
  }

  function datumZeigen(iso) {
    var p = String(iso || "").split("-");
    return p.length === 3 ? p[2] + "." + p[1] + "." + p[0] : String(iso || "");
  }

  function bilanzText(t) {
    return t.s + "-" + t.n + (t.u > 0 ? "-" + t.u : "");
  }

  function zahlText(x) {
    return String(Math.round(x * 2) / 2).replace(".", ",");
  }

  function spieleText(x) {
    return x === 1 ? "1 Spiel" : zahlText(x) + " Spiele";
  }

  function restText(t) {
    var rest = t.geplant - t.spiele.length;
    if (rest <= 0) { return "alle gespielt"; }
    return "noch " + rest + (rest === 1 ? " Spiel" : " Spiele");
  }

  function ersteGross(text) {
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  function zeileBauen(t) {
    var marken = [];
    if (t.art === "division") { marken.push(el("span", { klasse: "po-pille sieger", text: "Divisionssieger" })); }
    if (t.art === "wildcard") { marken.push(el("span", { klasse: "po-pille wc", text: "Wildcard" })); }
    if (t.platz === 1) { marken.push(el("span", { klasse: "po-pille frei", text: "Freilos" })); }
    if (t.abstand !== null && t.abstand <= KNAPP) {
      marken.push(el("span", { klasse: "po-pille knapp", text: t.art === "wildcard" ? "knapp drin" : "knapp draußen" }));
    }
    var teile = [t.conference + " " + t.division];
    if (t.abstand !== null) {
      if (t.abstand === 0) {
        teile.push("gleiche Bilanz wie Platz " + t.abstandPlatz);
      } else if (t.art === "wildcard") {
        teile.push("Vorsprung auf Platz " + t.abstandPlatz + ": " + spieleText(t.abstand));
      } else {
        teile.push("Rückstand auf Platz " + t.abstandPlatz + ": " + spieleText(t.abstand));
      }
    }
    var mitte = [
      el("span", { klasse: "po-name", text: t.name }),
      marken.length ? el("span", { klasse: "po-marken" }, marken) : null,
      el("span", { klasse: "po-klein", text: teile.join(" · ") })
    ];
    if (t.hinweise.length) {
      mitte.push(el("span", { klasse: "po-klein po-grund" + (t.offen ? " offen" : ""), text: t.hinweise.map(ersteGross).join(" · ") }));
    }
    return el("li", { klasse: "eintrag po-zeile po-" + t.art }, [
      el("span", { klasse: "po-platz" }, [
        el("span", { klasse: "nur-vorlesen", text: "Platz " }),
        document.createTextNode(String(t.platz))
      ]),
      el("span", { klasse: "po-mitte" }, mitte),
      el("span", { klasse: "po-bilanz" }, [
        el("b", { text: bilanzText(t) }),
        el("small", { text: restText(t) })
      ])
    ]);
  }

  function listeBauen(teams, start) {
    var ol = el("ol", { klasse: "po-liste", attr: { start: String(start) } });
    teams.forEach(function (t) { ol.appendChild(zeileBauen(t)); });
    return ol;
  }

  function abschnittKopf(titel, unter) {
    return el("h3", { klasse: "po-titel" }, [
      el("span", { text: titel }),
      unter ? el("small", { text: unter }) : null
    ]);
  }

  function conferenceZeigen(c) {
    var wurzel = document.getElementById("po-inhalt");
    wurzel.textContent = "";
    var farbe = c.name === "AFC" ? " afc" : (c.name === "NFC" ? " nfc" : "");
    wurzel.appendChild(el("h2", { klasse: "gruppe" + farbe, text: c.name }));
    var nSieger = 0;
    c.setzliste.forEach(function (t) {
      if (t.art === "division") { nSieger += 1; }
    });
    var sieger = c.setzliste.slice(0, nSieger);
    var wildcards = c.setzliste.slice(nSieger);
    var aus = c.draussen.slice(0, 3);
    var weitere = c.draussen.slice(3);
    wurzel.appendChild(abschnittKopf("Divisionssieger", "Platz 1 bis " + nSieger));
    wurzel.appendChild(listeBauen(sieger, 1));
    if (wildcards.length) {
      wurzel.appendChild(abschnittKopf("Wildcards, knapp drin", "Platz " + (nSieger + 1) + " bis " + c.setzliste.length));
      wurzel.appendChild(listeBauen(wildcards, nSieger + 1));
    }
    if (aus.length) {
      wurzel.appendChild(el("div", { klasse: "po-strich", attr: { role: "separator" } }, [el("span", { text: "Playoff-Strich" })]));
      wurzel.appendChild(abschnittKopf("Knapp draußen", "Platz " + aus[0].platz + " bis " + aus[aus.length - 1].platz));
      wurzel.appendChild(listeBauen(aus, aus[0].platz));
    }
    if (weitere.length) {
      wurzel.appendChild(el("details", { klasse: "po-info" }, [
        el("summary", { text: "Weitere Teams der " + c.name + " (Platz " + weitere[0].platz + " bis " + weitere[weitere.length - 1].platz + ")" }),
        listeBauen(weitere, weitere[0].platz)
      ]));
    }
  }

  function standTexte(stand, datei) {
    if (stand.gespielt === 0) { return "In der Datei steht noch kein Ergebnis."; }
    var zeile1;
    if (stand.gespielt === stand.gesamt) {
      zeile1 = "Hauptrunde beendet: alle " + stand.gesamt + " Spiele sind gespielt.";
    } else if (stand.wocheKomplett) {
      zeile1 = "Stand: nach Woche " + stand.letzteWoche + ".";
    } else {
      zeile1 = "Stand: Woche " + stand.letzteWoche + " läuft, " + stand.wocheGespielt + " von " + stand.wocheGesamt + " Spielen sind gespielt.";
    }
    var zeile2 = "Ergebnisse bis " + datumZeigen(stand.letztesDatum) + (datei.stand ? ", Datei vom " + datumZeigen(datei.stand) : "") + ".";
    return zeile1 + " " + zeile2 + " Quelle: nflverse (CC BY 4.0).";
  }

  // Wie viele Spiele sind laut Spielplan schon seit Tagen vorbei, haben aber noch kein Ergebnis?
  function ohneErgebnis(spiele) {
    var jetzt = new Date();
    var heute = Date.UTC(jetzt.getFullYear(), jetzt.getMonth(), jetzt.getDate());
    var anzahl = 0;
    spiele.forEach(function (sp) {
      var fertig = typeof sp.gastPunkte === "number" && typeof sp.heimPunkte === "number";
      if (fertig || !sp.datum) { return; }
      var p = String(sp.datum).split("-");
      if (p.length !== 3) { return; }
      var tag = Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
      if ((heute - tag) / 86400000 >= TAGE_VERALTET) { anzahl += 1; }
    });
    return anzahl;
  }

  function laden(datei) {
    return fetch(datei, { cache: "no-cache" }).then(function (antwort) {
      if (!antwort.ok) { throw new Error(datei + ": " + antwort.status); }
      return antwort.json();
    });
  }

  // In der Vorschau (Unterordner /vorschau/) liegen die Daten vielleicht nur in der echten App eine Ebene höher.
  function ladenMitReserve(datei) {
    return laden(datei).catch(function (fehler) {
      if (/\/vorschau(\/|$)/.test(window.location.pathname)) { return laden("../" + datei); }
      throw fehler;
    });
  }

  function fehlerZeigen(text) {
    var laden_ = document.getElementById("laden");
    var fehler = document.getElementById("fehler");
    if (laden_) { laden_.hidden = true; }
    if (fehler) {
      fehler.textContent = text;
      fehler.hidden = false;
    }
  }

  function starten() {
    Promise.all([ladenMitReserve(DATEIEN.spielplan), ladenMitReserve(DATEIEN.teams)]).then(function (r) {
      var plan = r[0];
      var teams = r[1];
      if (!plan || !Array.isArray(plan.spiele) || !teams || !Array.isArray(teams.teams) || teams.teams.length === 0) {
        throw new Error("Die Dateien haben nicht das erwartete Format.");
      }
      var ergebnis = berechnen(plan.spiele, teams.teams);
      document.getElementById("laden").hidden = true;
      var kopfDatum = document.getElementById("kopf-datum");
      if (kopfDatum && plan.saison) { kopfDatum.textContent = "Playoff-Bild der NFL-Saison " + plan.saison; }
      document.getElementById("po-wurzel").hidden = false;
      document.getElementById("po-stand").textContent = standTexte(ergebnis.stand, plan);

      var warnungen = ergebnis.warnungen.slice();
      var fehlend = ohneErgebnis(plan.spiele);
      if (fehlend > 0) {
        warnungen.push("Zu " + fehlend + " Spielen, die schon vorbei sein müssten, fehlt noch das Ergebnis. Das Bild stimmt wieder, sobald die Daten erneuert sind.");
      }
      var warnFeld = document.getElementById("po-warnung");
      if (warnungen.length) {
        warnFeld.textContent = warnungen.join(" ");
        warnFeld.hidden = false;
      }

      var inhalt = document.getElementById("po-inhalt");
      if (ergebnis.stand.gespielt === 0) {
        inhalt.textContent = "Die Saison hat noch nicht begonnen. Sobald Ergebnisse da sind, erscheint hier das Playoff-Bild.";
        return;
      }
      var tabs = document.getElementById("po-tabs");
      var knoepfe = {};
      var zeigen = function (name, hashSetzen) {
        ergebnis.conferences.forEach(function (c) {
          knoepfe[c.name].setAttribute("aria-pressed", c.name === name ? "true" : "false");
          if (c.name === name) { conferenceZeigen(c); }
        });
        if (hashSetzen) {
          try { window.history.replaceState(null, "", "#" + name.toLowerCase()); } catch (e) { /* ohne Adresszeile egal */ }
        }
      };
      ergebnis.conferences.forEach(function (c) {
        var knopf = el("button", { text: c.name, attr: { type: "button", "aria-pressed": "false" } });
        knopf.addEventListener("click", function () { zeigen(c.name, true); });
        knoepfe[c.name] = knopf;
        tabs.appendChild(knopf);
      });
      var gewuenscht = String(window.location.hash || "").replace("#", "").toUpperCase();
      zeigen(knoepfe[gewuenscht] ? gewuenscht : ergebnis.conferences[0].name, false);
    }).catch(function (fehler) {
      var meldung = fehler && fehler.message ? " (Meldung: " + fehler.message + ")" : "";
      fehlerZeigen("Das Playoff-Bild lässt sich gerade nicht anzeigen. Bitte später noch einmal versuchen." + meldung);
    });
  }

  if (document.getElementById("po-wurzel")) { starten(); }
})();
