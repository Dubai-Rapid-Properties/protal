/**
 * Google Apps Script for the Gmail inbox Airbnb writes to. Every ten minutes
 * it sends new Airbnb reservation emails to the portal, which takes the guest
 * count from each one (src/app/api/cron/airbnb-email).
 *
 * Setup, once, signed in as that inbox at script.google.com:
 *   1. New project, paste this file, save.
 *   2. Project Settings -> Script properties -> add AIRBNB_EMAIL_SECRET with
 *      the same value as the Cloudflare secret of that name on drp-portal.
 *   3. Run `install` once and allow access to Gmail and external requests.
 *
 * Nothing in the inbox is changed except a "DRP sent" label on each email
 * that reached the portal, so it is not sent twice.
 */

var PORTAL = "https://admin.dubairapidproperties.com/api/cron/airbnb-email";
var LABEL = "DRP sent";
// Airbnb's reservation emails: confirmed, altered, request accepted.
var QUERY = 'from:airbnb.com newer_than:3d -label:"' + LABEL + '" ' +
  "subject:(reservation OR booking OR confirmed OR altered OR arrives)";

function sendAirbnbEmails() {
  var secret = PropertiesService.getScriptProperties().getProperty("AIRBNB_EMAIL_SECRET");
  if (!secret) throw new Error("Script property AIRBNB_EMAIL_SECRET is not set");
  secret = secret.trim();
  var label = GmailApp.getUserLabelByName(LABEL) || GmailApp.createLabel(LABEL);

  GmailApp.search(QUERY, 0, 50).forEach(function (thread) {
    var allSent = true;
    thread.getMessages().forEach(function (message) {
      var response = UrlFetchApp.fetch(PORTAL, {
        method: "post",
        contentType: "message/rfc822",
        payload: Utilities.newBlob(message.getRawContent()).getBytes(),
        headers: { Authorization: "Bearer " + secret },
        muteHttpExceptions: true,
      });
      var code = response.getResponseCode();
      console.log(message.getSubject() + " -> " + code + " " + response.getContentText().slice(0, 300));
      if (code !== 200) allSent = false;
    });
    if (allSent) thread.addLabel(label);
  });
}

/** Run once: checks every ten minutes from now on. */
function install() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "sendAirbnbEmails") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("sendAirbnbEmails").timeBased().everyMinutes(10).create();
  sendAirbnbEmails();
}
