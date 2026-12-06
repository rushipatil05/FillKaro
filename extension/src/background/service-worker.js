/**
 * service-worker.js — MV3 Background Service Worker
 * Handles extension install lifecycle.
 */

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') {
    console.log('[FillKaro] Extension installed');
  }
});
