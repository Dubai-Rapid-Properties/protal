/**
 * The "D|R|P for Airbnb" browser extension (Chrome, Edge, Brave), built on
 * download for the portal it came from. It does what the bookmark buttons do,
 * without the bookmarks: a small D|R|P button on Airbnb's pages imports the
 * listing (or its prices) to /units/from-airbnb, or sends a reservation to
 * /bookings/from-airbnb.
 *
 * The listing is read by the same collectAirbnbListing as the bookmarklet and
 * handed over the same way, in the new tab's URL fragment (#...), so the
 * portal pages need nothing new to receive it.
 *
 * Prices also sync on their own: while a listing's Pricing or Calendar page is
 * open on Airbnb, each time its prices change on screen the extension sends
 * them to /units/from-airbnb/sync, which saves them on the unit (and so on the
 * website) as the signed-in staff member. That is the only call it makes, and
 * it asks for no permissions beyond running on Airbnb's pages and this portal.
 */
import { collectorSource } from "@/lib/airbnb/listing-collect";
import { EXTENSION_VERSION } from "@/lib/airbnb/extension-version";

export { EXTENSION_VERSION };

/** The folder the .zip unpacks to (the one staff pick in "Load unpacked"). */
export const EXTENSION_FOLDER = "drp-airbnb";

/** Airbnb's sites (match patterns cannot wildcard a domain's ending). */
const AIRBNB_DOMAINS = [
  "airbnb.com",
  "airbnb.ae",
  "airbnb.co.uk",
  "airbnb.ca",
  "airbnb.com.au",
  "airbnb.co.in",
  "airbnb.ie",
  "airbnb.de",
  "airbnb.fr",
  "airbnb.es",
  "airbnb.it",
  "airbnb.nl",
  "airbnb.ch",
  "airbnb.com.sg",
];

/** The portal's own pages, for "is the extension installed?" (any port). */
function portalMatch(adminUrl: string): string {
  const u = new URL(adminUrl);
  return `${u.protocol}//${u.hostname}/*`;
}

function manifest(adminUrl: string, withIcon: boolean) {
  const icons = withIcon ? { "16": "icon.png", "32": "icon.png", "48": "icon.png", "128": "icon.png" } : undefined;
  return {
    manifest_version: 3,
    name: "D|R|P for Airbnb",
    version: EXTENSION_VERSION,
    description: "Imports Airbnb listings, prices and reservations into the D|R|P portal.",
    ...(icons ? { icons } : {}),
    action: { default_title: "D|R|P: import this Airbnb page", ...(icons ? { default_icon: icons } : {}) },
    background: { service_worker: "background.js" },
    // Lets the background send the price sync with the staff member's portal session.
    host_permissions: [portalMatch(adminUrl)],
    content_scripts: [
      { matches: AIRBNB_DOMAINS.map((d) => `https://*.${d}/*`), js: ["airbnb.js"], run_at: "document_idle" },
      { matches: [portalMatch(adminUrl)], js: ["portal.js"], run_at: "document_idle" },
    ],
  };
}

/** Runs on Airbnb: the floating button and its two actions. */
function airbnbScript(adminUrl: string): string {
  return `// D|R|P for Airbnb, version ${EXTENSION_VERSION}. Built by the portal: download it again rather than editing.
(function () {
  if (window.top !== window || document.getElementById("drp-airbnb-button")) return;
  var PORTAL = ${JSON.stringify(adminUrl)};
  var collectAirbnbListing = ${collectorSource()};

  function open(path, data) {
    chrome.runtime.sendMessage({ open: PORTAL + path + "#" + encodeURIComponent(JSON.stringify(data)) });
  }

  // After the extension is updated or reloaded, a page opened before can no longer reach it.
  function isStale(e) {
    return /context invalidated|Extension context|Receiving end does not exist/i.test(String(e && e.message));
  }
  var RELOAD = "the extension was updated: reload this Airbnb page (F5), then try again.";

  function importListing() {
    try {
      open("/units/from-airbnb", collectAirbnbListing(document, location.href, true));
    } catch (e) {
      alert(isStale(e) ? "D|R|P: " + RELOAD : "D|R|P could not read this page (" + String(e && e.message).slice(0, 200) + "). Use copy and paste on the portal's Import from Airbnb page instead, and tell the portal's admin this message.");
    }
  }

  // Automatic price sync. A listing's own host pages (Pricing, Calendar) only:
  // other host pages show no one listing's prices.
  var AUTO_KEY = "drp-auto-prices";
  var autoOff = false;
  try { autoOff = localStorage.getItem(AUTO_KEY) === "off"; } catch (e) {}
  var lastSig = "";
  var lastRun = 0;
  var timer = null;
  var sending = false;

  function isListingHostPage() {
    return /\\/(hosting\\/listings(\\/editor)?|hosting\\/calendar|manage-your-space|multicalendar)\\/\\d{3,25}/i.test(location.pathname);
  }

  // What changes when the prices on screen change: the page's price settings,
  // the calendar's night labels and the lines of text that carry an amount.
  function signature(d) {
    var lines = String(d.text || "").split("\\n").filter(function (l) { return /\\d/.test(l) && /AED|[\\u0600-\\u06FF\\uFE70-\\uFEFF]|\\u20C3|USD|\\$|€|£|%/.test(l); });
    return JSON.stringify([location.pathname, d.prices, d.nights, d.months, lines]);
  }

  function schedule() {
    if (autoOff || timer || walking() || !isListingHostPage()) return;
    // Airbnb fills the page in pieces: read it once it has had a moment, at most every few seconds.
    timer = setTimeout(function () {
      timer = null;
      syncPrices();
    }, Math.max(4000, lastRun + 10000 - Date.now()));
  }

  // The listing the page was loaded for. Switching listings in the calendar swaps the URL before
  // the new listing's days arrive, so a listing reached that way is synced after a reload only.
  var loadedListing = listingInPath();
  function listingInPath() {
    var m = location.pathname.match(/\\/(\\d{3,25})(\\/|$)/);
    return m ? m[1] : null;
  }
  var switchedNoted = "";

  function syncPrices() {
    if (autoOff || sending || walking() || !isListingHostPage()) return;
    if (listingInPath() !== loadedListing) {
      if (switchedNoted !== listingInPath()) note("press ⌘R (Ctrl+R) to sync this listing's prices: listings opened from the calendar's list are synced after a reload.");
      switchedNoted = listingInPath() || "";
      return;
    }
    lastRun = Date.now();
    var d;
    try {
      d = collectAirbnbListing(document, location.href, true, false);
    } catch (e) {
      // Said once per kind of failure, not every few seconds.
      var why = "read:" + String(e && e.message);
      if (why !== lastSig) note("could not read this page's prices (" + String(e && e.message).slice(0, 200) + ").", true);
      lastSig = why;
      return;
    }
    var sig = signature(d);
    if (sig === lastSig) return;
    if (!Object.keys(d.prices).length && !d.nights.length && !d.months.length && !/AED|[\\u0600-\\u06FF\\uFE70-\\uFEFF]|\\u20C3|USD|\\$|€|£/.test(d.text)) return;
    sending = true;
    lastSig = sig;
    // The page's JSON is as it was when the page loaded; after a change on Airbnb a fresh copy has the new settings.
    fetch(location.href, { credentials: "include", cache: "no-store" })
      .then(function (r) { return r.ok ? r.text() : ""; })
      .then(function (html) {
        if (!html) return;
        var fresh = collectAirbnbListing(new DOMParser().parseFromString(html, "text/html"), location.href, false, false);
        d.prices = fresh.prices;
      })
      .catch(function () {})
      .then(function () {
        try {
          chrome.runtime.sendMessage({ sync: d }, answered);
        } catch (e) {
          sending = false;
          autoOff = true;
          note(isStale(e) ? RELOAD : "could not send the prices (" + String(e && e.message).slice(0, 200) + ").", true);
        }
        function answered(res) {
          sending = false;
          if (chrome.runtime.lastError || !res) {
            lastSig = "";
            return note(RELOAD, true);
          }
          // The calendar's months as the portal read them ("Dec 2026: 31 days, 27 priced").
          var days = res.calendar ? " (calendar: " + res.calendar + ")" : typeof res.nights === "number" ? " (" + res.nights + " calendar days read)" : "";
          if (res.status === "saved") note("Prices saved to " + res.unit + days + ": " + res.changes.join(", ") + ". The website follows within minutes.");
          else if (res.status === "unchanged") note("Prices match " + res.unit + " in the portal" + days + ".");
          else {
            // Sent again once the page changes (or after signing in, on the next change).
            if (res.status === "signin" || res.status === "error") lastSig = "";
            note(res.message || "could not save the prices.", true);
          }
        }
      });
  }

  // "Sync all listings": opens each listing's calendar in turn (a fresh page each time), waits for
  // its months to load up to three months ahead, sends its prices, and at the end lists the results.
  // The queue lives in this tab's sessionStorage so it carries across the page loads.
  var ALL_KEY = "drp-sync-all";
  var MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
  function walkState() {
    try { return JSON.parse(sessionStorage.getItem(ALL_KEY) || "null"); } catch (e) { return null; }
  }
  function saveWalk(state) {
    try {
      if (state) sessionStorage.setItem(ALL_KEY, JSON.stringify(state));
      else sessionStorage.removeItem(ALL_KEY);
    } catch (e) {}
  }
  function walking() { return !!walkState(); }

  // The host's listings, as the calendar's list of listings has them in the page.
  function pageListings(doc) {
    var out = [];
    var seen = {};
    function add(id, title) {
      id = String(id);
      if (!/^\\d{3,25}$/.test(id) || seen[id] || out.length >= 200) return;
      seen[id] = true;
      out.push({ id: id, title: String(title || id).slice(0, 80) });
    }
    function walk(o, depth) {
      if (!o || typeof o !== "object" || depth > 40 || out.length >= 200) return;
      if (Array.isArray(o)) {
        for (var i = 0; i < o.length; i++) walk(o[i], depth + 1);
        return;
      }
      // The calendar's list of listings, under the names Airbnb's pages have used.
      if (o.listingId && /Listing/.test(String(o.__typename || "")) && (o.title || o.name || o.nickname)) {
        add(o.listingId, o.title || o.name || o.nickname);
      }
      for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) walk(o[k], depth + 1);
    }
    var scripts = doc.querySelectorAll('script[type="application/json"], script[id^="data-"]');
    for (var s = 0; s < scripts.length; s++) {
      try { walk(JSON.parse(scripts[s].textContent || ""), 0); } catch (e) {}
    }
    // Links to listings (the calendar's thumbnails, the Listings page's rows).
    var links = doc.querySelectorAll("a[href]");
    for (var l = 0; l < links.length; l++) {
      var m = (links[l].getAttribute("href") || "").match(/\\/(?:multicalendar|rooms|hosting\\/listings\\/editor|manage-your-space)\\/(\\d{3,25})/);
      if (m) add(m[1], (links[l].getAttribute("aria-label") || links[l].textContent || "").trim());
    }
    return out;
  }

  // The listings: this page, else this page and the Listings page read afresh from Airbnb.
  function findListings(done) {
    var found = pageListings(document);
    if (found.length > 1) return done(found);
    var pages = [location.href, location.origin + "/hosting/listings"];
    (function next() {
      var url = pages.shift();
      if (!url) return done(found);
      fetch(url, { credentials: "include", cache: "no-store" })
        .then(function (r) { return r.ok ? r.text() : ""; })
        .catch(function () { return ""; })
        .then(function (html) {
          if (html) {
            var more = pageListings(new DOMParser().parseFromString(html, "text/html"));
            // Listing numbers anywhere in the page's data, when no named list was found.
            if (!more.length) {
              var re = /"listingId"\\s*:\\s*"?(\\d{6,25})/g;
              var m;
              var seenIds = {};
              while ((m = re.exec(html)) && more.length < 200) {
                if (!seenIds[m[1]]) { seenIds[m[1]] = true; more.push({ id: m[1], title: "Listing " + m[1] }); }
              }
            }
            var have = {};
            found.forEach(function (f) { have[f.id] = true; });
            more.forEach(function (f) { if (!have[f.id]) { have[f.id] = true; found.push(f); } });
          }
          if (found.length > 1) return done(found);
          next();
        });
    })();
  }

  function startWalk() {
    note("finding your listings…", false, true);
    findListings(function (listings) {
      if (!listings.length) return note("no listings were found on this page. Open Calendar or Listings on Airbnb, reload (F5) and try again.", true);
      saveWalk({ listings: listings, i: 0, results: [] });
      openNext();
    });
  }
  function stopWalk(why) {
    saveWalk(null);
    note(why || "stopped syncing all listings.", true, true);
  }
  function openNext() {
    var state = walkState();
    location.assign(location.origin + "/multicalendar/" + state.listings[state.i].id);
  }

  // Waits until the month three months ahead has loaded with its prices, scrolling to make it load.
  function waitForMonths(done) {
    var t = new Date();
    var ahead = new Date(t.getFullYear(), t.getMonth() + 3, 1);
    var want = MONTH_NAMES[ahead.getMonth()] + " " + ahead.getFullYear();
    var money = /AED|USD|EUR|GBP|SAR|[؀-ۿﹰ-﻿]|⃃|\\$|€|£/;
    var tries = 0;
    (function check() {
      var grids = document.querySelectorAll('[role="grid"]');
      for (var g = 0; g < grids.length; g++) {
        if ((grids[g].getAttribute("aria-label") || "").toLowerCase() === want && money.test(grids[g].textContent || "")) {
          return setTimeout(function () { done(true); }, 1500);
        }
      }
      if (++tries > 30) return done(false);
      if (grids.length) grids[grids.length - 1].scrollIntoView({ block: "end" });
      else window.scrollBy(0, 600);
      setTimeout(check, 1000);
    })();
  }

  function walkStep() {
    var state = walkState();
    if (!state) return;
    var here = state.listings[state.i];
    if (!here || listingInPath() !== here.id) return stopWalk("stopped syncing all listings: another page was opened.");
    note("syncing all listings: " + (state.i + 1) + " of " + state.listings.length + ", " + here.title + "…", false, true);
    waitForMonths(function (loaded) {
      var d;
      try { d = collectAirbnbListing(document, location.href, true, false); } catch (e) { d = null; }
      var record = function (line) {
        var now = walkState();
        if (!now) return;
        now.results.push(here.title + ": " + line);
        now.i++;
        saveWalk(now);
        if (now.i < now.listings.length) return openNext();
        saveWalk(null);
        note("all " + now.listings.length + " listings synced:\\n• " + now.results.join("\\n• "), false, true);
      };
      if (!d) return record("the page could not be read");
      try {
        chrome.runtime.sendMessage({ sync: d }, function (res) {
          if (chrome.runtime.lastError || !res) return stopWalk(RELOAD);
          var months = String(res.calendar || "").match(/[A-Z][a-z]{2} \\d{4}(?=: \\d)/g);
          var read = months ? " (" + months.join(", ") + ")" : loaded ? "" : " (the calendar did not load)";
          if (res.status === "saved") record("updated" + read);
          else if (res.status === "unchanged") record("already up to date" + read);
          else if (res.status === "signin") stopWalk(res.message);
          else record(res.message || "not saved");
        });
      } catch (e) {
        stopWalk(isStale(e) ? RELOAD : "stopped: " + String(e && e.message));
      }
    });
  }

  // "Copy all photos": reads every listing's own page (in this tab, as the signed-in host), sends
  // its photos to the portal, which copies them to the unit's website gallery a few at a time.
  var copying = false;
  function sendPhotos(d) {
    return new Promise(function (resolve) {
      try {
        chrome.runtime.sendMessage({ photos: d }, function (res) {
          resolve(chrome.runtime.lastError || !res ? { status: "error", message: RELOAD } : res);
        });
      } catch (e) {
        resolve({ status: "error", message: isStale(e) ? RELOAD : String(e && e.message) });
      }
    });
  }
  function copyAllPhotos() {
    if (copying) return note("already copying photos.");
    copying = true;
    note("finding your listings…", false, true);
    findListings(function (listings) {
      if (!listings.length) {
        copying = false;
        return note("no listings were found on this page. Open Calendar or Listings on Airbnb, reload (F5) and try again.", true);
      }
      copyEach(listings);
    });
  }
  function copyEach(listings) {
    var results = [];
    var i = 0;
    function next() {
      if (i >= listings.length) {
        copying = false;
        return note("photos of all " + listings.length + " listings:\\n• " + results.join("\\n• "), false, true);
      }
      var here = listings[i++];
      note("copying photos: " + i + " of " + listings.length + ", " + here.title + "…", false, true);
      var url = location.origin + "/rooms/" + here.id;
      fetch(url, { credentials: "include", cache: "no-store" })
        .then(function (r) { return r.ok ? r.text() : ""; })
        .catch(function () { return ""; })
        .then(function (html) {
          if (!html) {
            results.push(here.title + ": the listing page could not be opened");
            return next();
          }
          var d;
          try { d = collectAirbnbListing(new DOMParser().parseFromString(html, "text/html"), url, false, false); } catch (e) { d = null; }
          if (!d || !d.photos.length) {
            results.push(here.title + ": no photos found on the listing page");
            return next();
          }
          var rounds = 0;
          (function send() {
            sendPhotos(d).then(function (res) {
              if (res.status === "signin") {
                copying = false;
                return note(res.message, true, true);
              }
              if (res.status === "saved" && res.left > 0 && ++rounds < 20) {
                note("copying photos: " + i + " of " + listings.length + ", " + here.title + " (" + res.left + " left)…", false, true);
                return send();
              }
              if (res.status === "saved") results.push(here.title + ": " + res.photos + " photos on " + res.unit + (res.failed ? " (" + res.failed + " could not be copied)" : ""));
              else if (res.status === "unchanged") results.push(here.title + ": already has its " + res.photos + " photos");
              else results.push(here.title + ": " + (res.message || "not saved"));
              next();
            });
          })();
        });
    }
    next();
  }

  // Guests: a reservation's page (its address carries the confirmation code) sends its adults,
  // children and infants to the portal on its own, once per reservation, as soon as they are on screen.
  var GUESTS_KEY = "drp-guests-walk";
  var guestsSent = {};
  var guestTimer = null;
  function codeInPath() {
    var m = (location.pathname + location.search).match(/\\b(HM[A-Z0-9]{8})\\b/);
    return m ? m[1] : null;
  }
  function guestState() {
    try { return JSON.parse(sessionStorage.getItem(GUESTS_KEY) || "null"); } catch (e) { return null; }
  }
  function saveGuestState(state) {
    try {
      if (state) sessionStorage.setItem(GUESTS_KEY, JSON.stringify(state));
      else sessionStorage.removeItem(GUESTS_KEY);
    } catch (e) {}
  }
  function guestText() { return String(document.body.innerText || "").slice(0, 60000); }
  function sendGuests(code, done) {
    try {
      chrome.runtime.sendMessage({ guests: { u: location.href, t: guestText() } }, function (res) {
        done(chrome.runtime.lastError || !res ? { status: "error", message: RELOAD } : res);
      });
    } catch (e) {
      done({ status: "error", message: isStale(e) ? RELOAD : String(e && e.message) });
    }
  }
  function guestLine(res) {
    if (res.status === "saved") return "guests saved: " + res.guests + " on " + res.stays.join(", ");
    if (res.status === "unchanged") return "guests already in the portal: " + res.guests;
    if (res.status === "waiting") return res.guests + " kept for " + res.code + ": the stay is not in the portal yet";
    return res.message || "guests not saved";
  }
  function scheduleGuests() {
    var code = codeInPath();
    if (!code || guestsSent[code] || guestTimer || guestState()) return;
    guestTimer = setTimeout(function () {
      guestTimer = null;
      var now = codeInPath();
      if (!now || guestsSent[now] || !/\\b\\d{1,2}\\s+adults?\\b/i.test(guestText())) return;
      guestsSent[now] = true;
      sendGuests(now, function (res) {
        if (res.status === "signin" || res.status === "error") guestsSent[now] = false;
        if (res.status !== "skipped") note(guestLine(res), res.status === "signin" || res.status === "error");
      });
    }, 2500);
  }

  // "Fill missing guest counts": the portal lists the upcoming Airbnb stays with no guests; each
  // reservation is opened in turn in this tab, its guests sent, and the results listed at the end.
  function startGuests() {
    note("asking the portal which stays have no guests…", false, true);
    try {
      chrome.runtime.sendMessage({ guestList: true }, function (res) {
        if (chrome.runtime.lastError || !res) return note(RELOAD, true, true);
        if (res.status !== "list") return note(res.message || "the portal did not answer.", true, true);
        if (!res.codes.length) return note("every upcoming Airbnb stay has its guests.", false, true);
        saveGuestState({ codes: res.codes, i: 0, saved: 0, results: [] });
        openGuest();
      });
    } catch (e) {
      note(isStale(e) ? RELOAD : String(e && e.message), true, true);
    }
  }
  function openGuest() {
    var state = guestState();
    location.assign(location.origin + "/hosting/reservations/details/" + state.codes[state.i]);
  }
  function stopGuests(why) {
    saveGuestState(null);
    note(why || "stopped filling guest counts.", true, true);
  }
  function guestStep() {
    var state = guestState();
    if (!state) return;
    var code = state.codes[state.i];
    if (codeInPath() !== code) return stopGuests("stopped filling guest counts: another page was opened.");
    note("filling guest counts: " + (state.i + 1) + " of " + state.codes.length + ", " + code + "…", false, true);
    var tries = 0;
    (function wait() {
      if (!/\\b\\d{1,2}\\s+adults?\\b/i.test(guestText()) && ++tries < 25) return setTimeout(wait, 1000);
      sendGuests(code, function (res) {
        var now = guestState();
        if (!now) return;
        if (res.status === "signin") return stopGuests(res.message);
        if (res.status === "saved") now.saved++;
        if (res.status !== "saved" && res.status !== "unchanged") now.results.push(code + ": " + (res.status === "skipped" ? "no guest count on its page" : guestLine(res)));
        guestsSent[code] = true;
        now.i++;
        saveGuestState(now);
        if (now.i < now.codes.length) return setTimeout(openGuest, 800);
        saveGuestState(null);
        note("guests saved on " + now.saved + " of " + now.codes.length + " stays." + (now.results.length ? "\\n• " + now.results.join("\\n• ") : ""), false, true);
      });
    })();
  }

  function sendReservation() {
    try {
      open("/bookings/from-airbnb", { u: location.href, t: String(document.body.innerText || "").slice(0, 60000) });
    } catch (e) {
      alert(isStale(e) ? "D|R|P: " + RELOAD : "D|R|P could not send this reservation (" + String(e && e.message).slice(0, 200) + ").");
    }
  }

  // A reservation's page sends the reservation; anything else is a listing,
  // its pricing or its calendar.
  function isReservation() {
    return /\\/(hosting\\/)?reservations?\\b|\\/trips\\//i.test(location.pathname) || /[?&]confirmationCode=/i.test(location.search);
  }

  var host = document.createElement("div");
  host.id = "drp-airbnb-button";
  host.style.cssText = "position:fixed;right:20px;bottom:20px;z-index:2147483647;";
  var root = host.attachShadow({ mode: "closed" });
  root.innerHTML =
    "<style>" +
    ":host{all:initial}" +
    "*{box-sizing:border-box;font:500 14px/1.2 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif}" +
    ".pill{display:flex;align-items:center;gap:6px;border:0;border-radius:999px;padding:10px 14px;background:#111;color:#fff;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.25)}" +
    ".pill b{font-weight:700;letter-spacing:.04em}" +
    ".menu{position:absolute;right:0;bottom:48px;min-width:230px;background:#fff;color:#111;border-radius:12px;padding:6px;box-shadow:0 8px 28px rgba(0,0,0,.22)}" +
    ".menu[hidden]{display:none}" +
    ".menu button{display:block;width:100%;text-align:left;border:0;background:none;padding:10px 12px;border-radius:8px;cursor:pointer;color:#111}" +
    ".menu button:hover,.menu button.hint{background:#f2f2f2}" +
    ".menu small{display:block;margin-top:3px;font-size:12px;font-weight:400;color:#666}" +
    ".menu .hide{color:#666;font-size:12px;font-weight:400}" +
    ".note{position:absolute;right:0;bottom:48px;width:300px;background:#111;color:#fff;border-radius:12px;padding:10px 12px;font-size:13px;font-weight:400;line-height:1.35;box-shadow:0 8px 28px rgba(0,0,0,.22);cursor:pointer}" +
    ".note.bad{background:#b42318}" +
    ".note.long{width:380px;max-height:60vh;overflow:auto;white-space:pre-line}" +
    ".note[hidden]{display:none}" +
    "</style>" +
    "<div class='note' hidden></div>" +
    "<div class='menu' hidden>" +
    "<button data-do='listing'>Import listing<small>Details and photos, or prices from Pricing / Calendar</small></button>" +
    "<button data-do='reservation'>Send reservation<small>Guest, dates and payout</small></button>" +
    "<button data-do='all'>Sync all listings<small>Every listing's prices, one after the other</small></button>" +
    "<button data-do='guests'>Fill missing guest counts<small>Opens each upcoming stay with no guests and saves them</small></button>" +
    "<button data-do='photos'>Copy all photos<small>Every listing's photos to the Holiday Homes website</small></button>" +
    "<button data-do='auto' class='hide'></button>" +
    "<button data-do='hide' class='hide'>Hide this button on this page</button>" +
    "</div>" +
    "<button class='pill' title='D|R|P: import this Airbnb page'><b>D|R|P</b> Import</button>";

  var menu = root.querySelector(".menu");
  var noteBox = root.querySelector(".note");
  var noteTimer = null;
  // \`stay\`: kept until clicked (progress and results of "Sync all listings").
  function note(text, bad, stay) {
    menu.hidden = true;
    noteBox.textContent = "D|R|P: " + text;
    noteBox.className = (bad ? "note bad" : "note") + (text.indexOf("\\n") >= 0 ? " long" : "");
    noteBox.hidden = false;
    clearTimeout(noteTimer);
    if (!stay) noteTimer = setTimeout(function () { noteBox.hidden = true; }, bad ? 15000 : 8000);
  }
  noteBox.addEventListener("click", function () { noteBox.hidden = true; });
  var autoItem = root.querySelector("button[data-do='auto']");
  function showAuto() {
    autoItem.textContent = autoOff ? "Turn on automatic price sync" : "Turn off automatic price sync";
  }
  showAuto();
  var allItem = root.querySelector("button[data-do='all']");
  var guestsItem = root.querySelector("button[data-do='guests']");
  function toggle(show) {
    menu.hidden = show === undefined ? !menu.hidden : !show;
    if (!menu.hidden) noteBox.hidden = true;
    allItem.firstChild.textContent = walking() ? "Stop syncing all listings" : "Sync all listings";
    guestsItem.firstChild.textContent = guestState() ? "Stop filling guest counts" : "Fill missing guest counts";
    var items = menu.querySelectorAll("button[data-do='listing'], button[data-do='reservation']");
    var suggested = isReservation() ? "reservation" : "listing";
    for (var i = 0; i < items.length; i++) items[i].classList.toggle("hint", items[i].getAttribute("data-do") === suggested);
  }
  root.querySelector(".pill").addEventListener("click", function () { toggle(); });
  menu.addEventListener("click", function (e) {
    var b = e.target.closest("button");
    if (!b) return;
    var what = b.getAttribute("data-do");
    toggle(false);
    if (what === "listing") importListing();
    else if (what === "reservation") sendReservation();
    else if (what === "hide") host.remove();
    else if (what === "photos") copyAllPhotos();
    else if (what === "guests") {
      if (guestState()) stopGuests();
      else startGuests();
    }
    else if (what === "all") {
      if (walking()) stopWalk();
      else startWalk();
    }
    else if (what === "auto") {
      autoOff = !autoOff;
      try { localStorage.setItem(AUTO_KEY, autoOff ? "off" : "on"); } catch (e) {}
      showAuto();
      lastSig = "";
      note(autoOff ? "Automatic price sync is off on this browser." : "Automatic price sync is on.");
      schedule();
    }
  });
  document.addEventListener("click", function (e) { if (!e.composedPath().includes(host)) toggle(false); });

  // The toolbar icon opens the same menu.
  chrome.runtime.onMessage.addListener(function (msg) {
    if (msg && msg.menu) {
      if (!host.isConnected) document.documentElement.appendChild(host);
      toggle(true);
    }
  });

  document.documentElement.appendChild(host);

  // Airbnb changes pages without loading them, and fills prices in as they arrive.
  new MutationObserver(function () {
    schedule();
    scheduleGuests();
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  if (guestState()) guestStep();
  else if (walking()) walkStep();
  else {
    schedule();
    scheduleGuests();
  }
})();
`;
}

/** Opens the portal tab next to the Airbnb one, sends the price sync; the toolbar icon opens the menu. */
function backgroundScript(adminUrl: string): string {
  return `// D|R|P for Airbnb, version ${EXTENSION_VERSION}.
var PORTAL = ${JSON.stringify(adminUrl)};

// The price sync, with the portal session (host_permissions lets it carry the cookie).
chrome.runtime.onMessage.addListener(function (msg, sender, reply) {
  if (!msg || !msg.sync) return;
  fetch(PORTAL + "/units/from-airbnb/sync", {
    method: "POST",
    credentials: "include",
    redirect: "manual",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(msg.sync),
  })
    .then(function (res) {
      // Signed out: the portal sends the request to its sign-in page.
      if (res.type === "opaqueredirect") return { status: "signin", message: "Sign in to the D|R|P portal in this browser to sync prices." };
      return res.json().catch(function () {
        return { status: "error", message: "The portal answered HTTP " + res.status + "." };
      });
    })
    .catch(function () {
      return { status: "error", message: "The portal could not be reached." };
    })
    .then(reply);
  return true;
});

// "Copy all photos": one listing's photos at a time, with the portal session.
chrome.runtime.onMessage.addListener(function (msg, sender, reply) {
  if (!msg || !msg.photos) return;
  fetch(PORTAL + "/units/from-airbnb/photos", {
    method: "POST",
    credentials: "include",
    redirect: "manual",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(msg.photos),
  })
    .then(function (res) {
      if (res.type === "opaqueredirect") return { status: "signin", message: "Sign in to the D|R|P portal in this browser to copy photos." };
      return res.json().catch(function () {
        return { status: "error", message: "The portal answered HTTP " + res.status + "." };
      });
    })
    .catch(function () {
      return { status: "error", message: "The portal could not be reached." };
    })
    .then(reply);
  return true;
});

// Guests: a reservation page's guests, and the list of stays still without them.
chrome.runtime.onMessage.addListener(function (msg, sender, reply) {
  if (!msg || (!msg.guests && !msg.guestList)) return;
  fetch(PORTAL + "/bookings/from-airbnb/guests", msg.guests ? {
    method: "POST",
    credentials: "include",
    redirect: "manual",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(msg.guests),
  } : { credentials: "include", redirect: "manual", cache: "no-store" })
    .then(function (res) {
      if (res.type === "opaqueredirect") return { status: "signin", message: "Sign in to the D|R|P portal in this browser to save guests." };
      return res.json().catch(function () {
        return { status: "error", message: "The portal answered HTTP " + res.status + "." };
      });
    })
    .catch(function () {
      return { status: "error", message: "The portal could not be reached." };
    })
    .then(reply);
  return true;
});

chrome.runtime.onMessage.addListener(function (msg, sender) {
  // Only ever opens this portal's pages.
  if (!msg || typeof msg.open !== "string" || msg.open.indexOf(PORTAL + "/") !== 0) return;
  var where = { url: msg.open };
  if (sender.tab) {
    where.index = sender.tab.index + 1;
    where.openerTabId = sender.tab.id;
  }
  chrome.tabs.create(where);
});

chrome.action.onClicked.addListener(function (tab) {
  // Not on Airbnb (or the page has not finished loading): the import page explains.
  chrome.tabs.sendMessage(tab.id, { menu: true }).catch(function () {
    chrome.tabs.create({ url: PORTAL + "/units/from-airbnb" });
  });
});
`;
}

/** Runs on the portal: tells the import pages the extension is installed. */
function portalScript(): string {
  return `// D|R|P for Airbnb, version ${EXTENSION_VERSION}.
window.addEventListener("message", function (e) {
  if (e.source === window && e.data && e.data.drpExtension === "ping") {
    window.postMessage({ drpExtension: "pong", version: ${JSON.stringify(EXTENSION_VERSION)} }, location.origin);
  }
});
`;
}

const README = `D|R|P for Airbnb
================

Install (once, on each computer; Chrome, Edge or Brave):
1. Keep this folder somewhere it will stay (e.g. Documents). Chrome runs it from here.
2. Open chrome://extensions (edge://extensions in Edge).
3. Turn on "Developer mode" (top right).
4. Click "Load unpacked" and choose this folder.

Use: on Airbnb, click the black "D|R|P Import" button at the bottom right of the page.
- Import listing: on the listing (airbnb.com/rooms/...), its Pricing page or its Calendar.
- Send reservation: on a reservation's details.
Stay signed in to the portal. Nothing is saved until you check it there and click Save.

Prices sync on their own: open a listing's Pricing page or Calendar on Airbnb
(and change prices there as usual). The extension saves the prices shown onto
the unit whose Airbnb calendar is that listing, and a note at the bottom right
says what changed. Amounts must be in AED. The button's menu turns this off.
A listing picked from the calendar's list of listings is synced after a reload.

Sync all listings (in the button's menu, on the Calendar in Month view): opens
every listing's calendar in turn, sends its prices for the next three months,
and lists the results at the end. Leave the tab alone until it is done.

Copy all photos (in the button's menu, on the Calendar in Month view): reads
every listing's page and copies its photos, in Airbnb's order, to the unit's
gallery on the Holiday Homes website (photos added in the portal stay, after
them). Leave the tab open until the results are listed.

Guests: open a reservation on Airbnb (its details, whose address ends in the
HM... code) and the extension saves its adults, children and infants on the
stay with that code, with a note at the bottom right. "Fill missing guest
counts" in the button's menu opens every upcoming Airbnb stay that has no
guests in the portal, one after the other, and saves them. Leave the tab alone
until the results are listed.

Update: download the extension again from the portal's Import from Airbnb page,
replace this folder's files, and click the reload arrow on chrome://extensions.
`;

/** The extension's files, under its folder, for zip(). */
export function extensionFiles(adminUrl: string, icon: Uint8Array | null): Record<string, string | Uint8Array> {
  const portal = adminUrl.replace(/\/+$/, "");
  const files: Record<string, string | Uint8Array> = {
    "manifest.json": JSON.stringify(manifest(portal, Boolean(icon)), null, 2) + "\n",
    "airbnb.js": airbnbScript(portal),
    "background.js": backgroundScript(portal),
    "portal.js": portalScript(),
    "README.txt": README,
  };
  if (icon) files["icon.png"] = icon;
  return Object.fromEntries(Object.entries(files).map(([name, body]) => [`${EXTENSION_FOLDER}/${name}`, body]));
}
