import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Play, ToggleLeft, ToggleRight, X, Eye, EyeOff, Save, Check, CheckCircle2, AlertTriangle, AlertCircle, Loader2 } from 'lucide-react';
import Header          from './components/Header';
import ProfileSelector from './components/ProfileSelector';
import { useChromeStorage } from './hooks/useChromeStorage';

/** Promise-based chrome.tabs.sendMessage with configurable timeout */
function sendMsg(tabId, msg, ms = 8000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Timeout after ' + ms + 'ms')), ms);
    chrome.tabs.sendMessage(tabId, msg, (res) => {
      clearTimeout(t);
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve(res);
    });
  });
}

/**
 * AI matching using Google Gemini API (generateContent with structured JSON).
 * Compares form field labels + context against saved profile field names.
 * Only field labels/context and profile keys are sent (never user values).
 */
async function matchWithGemini(apiKey, fields, profileMap) {
  if (!apiKey) return null;

  const profileKeys = Object.keys(profileMap).filter(k => {
    const v = profileMap[k];
    return v !== undefined && v !== null && String(v).trim() !== '';
  });

  // Collect only fields that have usable context to avoid wasted tokens
  const fieldDescriptors = fields
    .map((f, idx) => ({
      index: idx,
      label: (f.label || f.ariaLabel || '').trim(),
      placeholder: (f.placeholder || '').trim(),
      name: (f.name || '').trim(),
      type: f.type || 'text',
      ...(Array.isArray(f.options) && f.options.length > 0
        ? { options: f.options.slice(0, 10).map(o => o.text || o.value).filter(Boolean) }
        : {}),
    }))
    .filter(f => f.label || f.placeholder || f.name);

  if (!fieldDescriptors.length || !profileKeys.length) return null;

  const prompt = `You are a form-field matching assistant.
Match each form field below to the single best matching profile field name from the available profile keys.

Rules:
1. Match by real-world semantic meaning and form context, NOT just similar or overlapping words.
   For example: "Phone" (device/model name) and "Phone Number" (contact number) are NOT equivalent; "10th %" and "CGPA" are NOT equivalent.
2. Return null for any field that has no clear match or is ambiguous. Never force a guess.
3. Return ONLY a valid JSON object mapping each form field "index" (as a string) to either the exact matching profile key string or null.
   Example: {"0": "Full Name", "1": "Email", "2": null}

Available profile keys:
${JSON.stringify(profileKeys)}

Form fields:
${JSON.stringify(fieldDescriptors)}`;

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0,
        },
      }),
      signal: AbortSignal.timeout(12000),
    }
  );

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(`Gemini ${res.status}: ${err?.error?.message || 'request failed'}`);
  }

  const data = await res.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  if (!rawText) return null;

  // Strip optional markdown code fences if present
  const cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  const parsed = JSON.parse(cleaned);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

  // Map returned keys case-insensitively back to exact profileMap keys & attach values locally
  const keyLookup = new Map(profileKeys.map(k => [k.toLowerCase().trim(), k]));
  const aiMatches = {};

  for (const [idxKey, matchedKey] of Object.entries(parsed)) {
    if (!matchedKey || typeof matchedKey !== 'string') continue;
    const exactKey = profileMap[matchedKey] !== undefined
      ? matchedKey
      : keyLookup.get(matchedKey.toLowerCase().trim());

    if (exactKey && profileMap[exactKey] !== undefined && profileMap[exactKey] !== '') {
      aiMatches[idxKey] = {
        key: exactKey,
        value: profileMap[exactKey],
      };
    }
  }

  console.log('[FillKaro] Gemini matched:', Object.keys(aiMatches).length, '/', fields.length, 'fields');
  return Object.keys(aiMatches).length > 0 ? aiMatches : null;
}

/* ── Settings Panel ────────────────────────────────────── */
function SettingsPanel({ geminiApiKey, onSaveKey, onClose }) {
  const [key,     setKey]     = useState(geminiApiKey || '');
  const [showKey, setShowKey] = useState(false);
  const [saved,   setSaved]   = useState(false);

  const handleSave = () => {
    onSaveKey(key);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 8 }}
      transition={{ duration: 0.15 }}
      className="flex-1 p-4 space-y-4 overflow-y-auto"
    >
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-slate-800">Settings</p>
        <button onClick={onClose} className="text-slate-400 hover:text-slate-600 transition-colors">
          <X size={16} />
        </button>
      </div>

      {/* Gemini API Key */}
      <div className="space-y-1.5">
        <label className="text-xs font-medium text-slate-600">
          Gemini API Key <span className="text-[10px] font-normal text-slate-400">(Priority matching)</span>
        </label>
        <div className="relative">
          <input
            type={showKey ? 'text' : 'password'}
            value={key}
            onChange={e => setKey(e.target.value)}
            placeholder="AIza…"
            className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 pr-9 focus:outline-none focus:ring-2 focus:ring-brand-400 text-slate-700 placeholder-slate-300"
          />
          <button
            onClick={() => setShowKey(v => !v)}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
          >
            {showKey ? <EyeOff size={13} /> : <Eye size={13} />}
          </button>
        </div>
        <p className="text-[10px] text-slate-400">
          When provided, Gemini AI matching is prioritized first, falling back to Dice coefficient if needed.{' '}
          <a
            href="https://aistudio.google.com/app/apikey"
            target="_blank"
            rel="noopener noreferrer"
            className="text-brand-500 underline"
          >
            Get a free key →
          </a>
        </p>
      </div>

      {/* Save Button */}
      <button
        onClick={handleSave}
        className="w-full btn-primary flex items-center justify-center gap-1.5 py-2 text-xs font-medium"
      >
        {saved ? (
          <><Check size={13} /> Key Saved!</>
        ) : (
          <><Save size={13} /> Save API Key</>
        )}
      </button>
    </motion.div>
  );
}

/* ── Main App ──────────────────────────────────────────── */
export default function App() {
  const {
    profiles,
    selectedProfile,
    selectProfile,
    geminiApiKey,
    saveGeminiKey,
    useGemini,
    toggleUseGemini,
  } = useChromeStorage();

  const [pageInfo,    setPageInfo]    = useState(null);
  const [fillStatus,  setFillStatus]  = useState('idle'); // idle | filling | filled | error
  const [fillResult,  setFillResult]  = useState(null);
  const [aiEngine,    setAiEngine]    = useState(null);  // 'gemini' | 'dice' | null
  const [activeView,  setActiveView]  = useState('main'); // 'main' | 'settings'

  // Automatically scan for open dashboard tabs and pull latest profiles
  const scanAndSyncFromDashboard = async () => {
    try {
      const tabs = await chrome.tabs.query({});
      for (const t of tabs) {
        if (!t?.id || !t?.url) continue;
        if (
          t.url.includes('localhost') ||
          t.url.includes('127.0.0.1') ||
          t.url.includes('fillkaro') ||
          t.url.includes('fill-karo')
        ) {
          try {
            const results = await chrome.scripting.executeScript({
              target: { tabId: t.id },
              func: () => {
                try {
                  return localStorage.getItem('fillkaro_profiles');
                } catch {
                  return null;
                }
              },
            });
            const raw = results?.[0]?.result;
            if (raw) {
              const parsed = JSON.parse(raw);
              if (Array.isArray(parsed) && parsed.length > 0) {
                await chrome.storage.local.set({ cachedProfiles: parsed });
                console.log('[FillKaro] Auto-synced', parsed.length, 'profiles from open tab:', t.url);
                return true;
              }
            }
          } catch {}
        }
      }
    } catch (e) {
      console.warn('[FillKaro] Auto-sync scan error:', e.message);
    }
    return false;
  };

  useEffect(() => {
    chrome.tabs.query({ active: true, currentWindow: true }, ([t]) => {
      if (!t || !t.url) {
        setPageInfo({ url: '', domain: '', title: '' });
        return;
      }
      let domain = '';
      try {
        domain = new URL(t.url).hostname;
      } catch {
        domain = '';
      }
      setPageInfo({ url: t.url, domain, title: t.title || '' });
    });

    // Auto-sync from dashboard on popup open
    scanAndSyncFromDashboard();
  }, []);

  // Chrome does not allow scripting on chrome:// or other system pages
  const isSystemPage = (url) => {
    if (!url) return true;
    return (
      url.startsWith('chrome://') ||
      url.startsWith('chrome-extension://') ||
      url.startsWith('about:') ||
      url.startsWith('edge://') ||
      url.startsWith('brave://') ||
      url.startsWith('data:') ||
      url === ''
    );
  };

  const onSystemPage = isSystemPage(pageInfo?.url || '');

  const handleAutofill = async () => {
    if (onSystemPage) {
      setFillStatus('error');
      setFillResult({ error: 'Navigate to a real website first — FillKaro cannot run on Chrome system pages.' });
      return;
    }

    if (!selectedProfile?.fieldMap || Object.keys(selectedProfile.fieldMap).length === 0) {
      setFillStatus('error');
      setFillResult({ error: 'Please select or configure a profile with fields first.' });
      return;
    }

    const profile = selectedProfile.fieldMap;

    setFillStatus('filling');
    setFillResult(null);
    setAiEngine(null);

    try {
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!activeTab?.id) throw new Error('No active tab found.');

      // Inject content script if not already present
      let needsInject = false;
      try {
        const ping = await sendMsg(activeTab.id, { action: 'PING' }, 1500);
        needsInject = !ping?.ok;
      } catch {
        needsInject = true;
      }

      if (needsInject) {
        try {
          await chrome.scripting.executeScript({ target: { tabId: activeTab.id }, files: ['content.js'] });
          await new Promise(r => setTimeout(r, 400));
        } catch {
          throw new Error('Could not connect to this page. Try refreshing the tab first, then try again.');
        }
      }

      // Scan the page for form fields
      const scanRes = await sendMsg(activeTab.id, { action: 'SCAN_FORM' });
      if (!scanRes?.success) throw new Error(scanRes?.error || 'Could not scan the page.');
      const currentFields = scanRes.fields || [];
      if (!currentFields.length) throw new Error('No fillable form fields found on this page.');

      // ── AI Matching: Gemini API → Dice fallback ──
      let aiMatches = {};
      let usedEngine = 'dice';
      let aiError = null;

      if (geminiApiKey && useGemini) {
        try {
          const geminiMatches = await matchWithGemini(geminiApiKey, currentFields, profile);
          if (geminiMatches && Object.keys(geminiMatches).length > 0) {
            aiMatches = geminiMatches;
            usedEngine = 'gemini';
          }
        } catch (err) {
          aiError = err.message;
          console.warn('[FillKaro] Gemini matching failed, falling back to Dice:', err.message);
        }
      }

      setAiEngine(usedEngine);

      // Fill the fields
      const res = await sendMsg(
        activeTab.id,
        {
          action:     'AUTOFILL',
          fields:     currentFields,
          profileMap: profile,
          options:    {
            threshold: 0.42,
            delayBetween: 50,
            aiMatches,
          },
        },
        30000,
      );

      if (!res?.success) throw new Error(res?.error || 'Autofill failed.');
      setFillResult({ ...res, ...(aiError ? { aiError } : {}) });
      setFillStatus('filled');
    } catch (err) {
      setFillStatus('error');
      setFillResult({ error: err.message });
    }
  };

  const profileMap = selectedProfile?.fieldMap || null;

  return (
    <div className="flex flex-col bg-white" style={{ width: 380, minHeight: 400 }}>
      <Header
        pageInfo={pageInfo}
        onSettingsClick={() => setActiveView(v => (v === 'settings' ? 'main' : 'settings'))}
        isSettingsOpen={activeView === 'settings'}
        onSyncClick={scanAndSyncFromDashboard}
      />

      <AnimatePresence mode="wait">
        {activeView === 'settings' ? (
          <SettingsPanel
            key="settings"
            geminiApiKey={geminiApiKey}
            onSaveKey={saveGeminiKey}
            onClose={() => setActiveView('main')}
          />
        ) : (
          <motion.div
            key="main"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            transition={{ duration: 0.15 }}
            className="flex-1 overflow-y-auto p-4 space-y-4"
          >
            {/* Clean Profile Dropdown Selector */}
            <ProfileSelector
              profiles={profiles}
              selected={selectedProfile}
              onSelect={selectProfile}
            />

            {/* Gemini AI matching toggle */}
            <div className="flex items-center justify-between bg-slate-50 rounded-xl px-3 py-2.5">
              <div>
                <p className="text-xs font-medium text-slate-700 flex items-center gap-1.5">
                  Gemini AI matching
                  {geminiApiKey && useGemini && (
                    <span className="text-[9px] font-semibold bg-violet-100 text-violet-600 px-1.5 py-0.5 rounded-full">ON</span>
                  )}
                  {(!geminiApiKey || !useGemini) && (
                    <span className="text-[9px] font-semibold bg-slate-200 text-slate-500 px-1.5 py-0.5 rounded-full">Dice only</span>
                  )}
                </p>
                <p className="text-[10px] text-slate-400">
                  {geminiApiKey
                    ? 'Gemini AI + Dice fallback'
                    : <span>No key set — <button onClick={() => setActiveView('settings')} className="text-brand-500 underline">add one in Settings</button></span>
                  }
                </p>
              </div>
              <button
                onClick={() => {
                  if (!geminiApiKey) { setActiveView('settings'); return; }
                  toggleUseGemini(!useGemini);
                }}
                className={`transition-transform active:scale-90 ${geminiApiKey && useGemini ? 'text-violet-500' : 'text-slate-300'}`}
              >
                {geminiApiKey && useGemini
                  ? <ToggleRight size={24} />
                  : <ToggleLeft size={24} />}
              </button>
            </div>

            {/* Result banner */}
            {fillStatus !== 'idle' && (
              <div className={`rounded-xl p-3 text-xs space-y-1 ${
                fillStatus === 'filled' ? 'bg-green-50 border border-green-200'
                : fillStatus === 'error' ? 'bg-red-50 border border-red-100'
                : 'bg-blue-50 border border-blue-100'
              }`}>
                {fillStatus === 'filling' && (
                  <p className="text-blue-600 flex items-center gap-1.5">
                    <Loader2 size={13} className="animate-spin shrink-0" /> Scanning &amp; filling fields…
                  </p>
                )}
                {fillStatus === 'filled' && fillResult && (
                  <>
                    <p className="font-medium text-green-700 flex items-center gap-1.5">
                      <CheckCircle2 size={14} className="shrink-0" />
                      Filled {fillResult.filled}/{fillResult.total} fields
                    </p>
                    {aiEngine && (
                      <p className="text-[10px] text-green-600">
                        {aiEngine === 'gemini'
                          ? 'Gemini AI + Dice fallback'
                          : 'Dice coefficient matching'}
                      </p>
                    )}
                    {fillResult.aiError && (
                      <p className="text-[10px] text-amber-600 border-t border-green-200 pt-1 mt-1 flex items-start gap-1">
                        <AlertTriangle size={12} className="shrink-0 mt-0.5" />
                        <span>AI fallback: {fillResult.aiError}</span>
                      </p>
                    )}
                  </>
                )}
                {fillStatus === 'error' && (
                  <p className="text-red-600 flex items-start gap-1.5">
                    <AlertCircle size={14} className="shrink-0 mt-0.5" />
                    <span>{fillResult?.error}</span>
                  </p>
                )}
              </div>
            )}

            {/* System page warning — show instead of making user click first */}
            {onSystemPage && (
              <div className="rounded-xl p-3 text-xs bg-amber-50 border border-amber-200 text-amber-800 space-y-0.5">
                <p className="font-semibold">System page detected</p>
                <p className="text-amber-700">
                  Open a real website (e.g. a Google Form, job application, or college admission form), then click the FillKaro icon again.
                </p>
              </div>
            )}

            {/* Autofill button */}
            <button
              onClick={handleAutofill}
              disabled={onSystemPage || fillStatus === 'filling' || !profileMap || Object.keys(profileMap).length === 0}
              className="w-full btn-primary flex items-center justify-center gap-2 py-3 disabled:opacity-50 text-sm"
            >
              <Play size={15} />
              {fillStatus === 'filling' ? 'Filling…' : 'Autofill Now'}
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
