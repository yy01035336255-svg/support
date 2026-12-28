/* ============================================================
   خدمة العملاء — منطق الشات واللوحة
   ------------------------------------------------------------
   • الشات: العميل يكتب → الرد من قاعدة المعرفة بس.
     مش لاقي إجابة / شكوى / طلب موظف → تحويل + تنبيه للمالك.
   • اللوحة: تنبيهات، سجل محادثات، قاعدة معرفة، إعدادات.
   • كل النداءات عبر دوال RPC محمية في سوبابيز (مفيش وصول مباشر للجداول).
   ============================================================ */
(function () {
  "use strict";

  var CFG = window.SUPPORT_CONFIG || {};
  var SB = String(CFG.supabaseUrl || "").replace(/\/+$/, "");
  var KEY = CFG.supabaseKey || "";
  var AI = CFG.ai || {};
  var LS_CHAT = "sa.chat", LS_HIST = "sa.hist", LS_PUB = "sa.pub", SS_CODE = "sa.code";

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function jget(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function jset(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

  var S = {
    online: true,
    chat: jget(LS_CHAT, null),
    hist: jget(LS_HIST, []),
    pub: jget(LS_PUB, null),
    code: "",
    admin: null,
    busy: false,
    timer: null
  };
  try { S.code = sessionStorage.getItem(SS_CODE) || ""; } catch (e) {}

  /* ------------------------------ نداء سوبابيز ------------------------------ */
  function rpc(fn, body) {
    if (!SB || !KEY) return Promise.reject(new Error("الإعدادات ناقصة"));
    return fetch(SB + "/rest/v1/rpc/" + fn, {
      method: "POST",
      headers: { "Content-Type": "application/json", "apikey": KEY, "Authorization": "Bearer " + KEY },
      body: JSON.stringify(body || {})
    }).then(function (res) {
      return res.text().then(function (t) {
        var data = null;
        try { data = t ? JSON.parse(t) : null; } catch (e) {}
        if (!res.ok) {
          var msg = (data && (data.message || data.hint || data.details)) || ("HTTP " + res.status);
          var err = new Error(msg); err.status = res.status; throw err;
        }
        return data;
      });
    });
  }

  function setNet(on) {
    S.online = !!on;
    var chip = $("#netChip"), txt = $("#netText");
    if (!chip || !txt) return;
    chip.className = "state " + (on ? "is-on" : "is-off");
    txt.textContent = on ? "متصل" : "محلي";
    chip.title = on ? "متصل بقاعدة البيانات" : "مفيش اتصال — الشات شغال على الجهاز ده بس";
  }

  /* ------------------------------ الشات ------------------------------ */
  function clock() {
    try { return new Date().toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" }); }
    catch (e) { return ""; }
  }

  function addMsg(kind, body, silent) {
    var log = $("#chatLog");
    if (!log) return null;
    var wrap = el("div", "msg msg--" + kind);
    wrap.appendChild(el("div", "msg__b", body));
    wrap.appendChild(el("div", "msg__t", clock()));
    log.appendChild(wrap);
    log.scrollTop = log.scrollHeight;
    if (!silent && (kind === "user" || kind === "ai")) {
      S.hist.push({ role: kind, body: body, at: new Date().toISOString() });
      if (S.hist.length > 80) S.hist = S.hist.slice(-80);
      jset(LS_HIST, S.hist);
    }
    return wrap;
  }
  function addSys(text) { return addMsg("sys", text, true); }
  function addTyping() {
    var log = $("#chatLog");
    var wrap = el("div", "msg msg--ai");
    var b = el("div", "msg__b");
    var dots = el("span", "typing");
    dots.appendChild(el("i")); dots.appendChild(el("i")); dots.appendChild(el("i"));
    b.appendChild(dots);
    wrap.appendChild(b);
    log.appendChild(wrap);
    log.scrollTop = log.scrollHeight;
    return wrap;
  }

  function postMsg(role, body) {
    if (!S.chat || !S.chat.token) return Promise.resolve(null);
    return rpc("support_post", { p_token: S.chat.token, p_role: role, p_body: body })
      .then(function (d) { setNet(true); return d; })
      .catch(function () { setNet(false); return null; });
  }

  function ensureChat() {
    if (S.chat && S.chat.token) return Promise.resolve(S.chat);
    return rpc("support_new_chat", { p_visitor: null }).then(function (d) {
      if (d && d.token) { S.chat = { id: d.id, token: d.token }; jset(LS_CHAT, S.chat); setNet(true); }
      return S.chat;
    }).catch(function () {
      S.chat = { id: "local", token: null };
      jset(LS_CHAT, S.chat);
      setNet(false);
      return S.chat;
    });
  }

  function escalateWords() {
    var s = (S.pub && S.pub.settings) || {};
    var w = s.escalate_words;
    if (!w || !w.length) w = ["استرجاع", "ارجاع", "فلوس", "شكوى", "اشتكي", "مدير", "حد بشري", "موظف", "نصب", "زعلان", "مش راضي"];
    return w;
  }

  function doEscalate(reason, snippet) {
    var line = "مش متأكد، هحوّلك لصاحب المتجر.";
    addMsg("ai", line);
    postMsg("ai", line);
    if (S.chat && S.chat.token) {
      rpc("support_escalate", { p_token: S.chat.token, p_reason: reason, p_snippet: String(snippet || "").slice(0, 300) })
        .then(function (d) {
          if (d && d.ok) addSys("صاحب المتجر وصله تنبيه بالمحادثة دي، وهو هيرد عليك هنا.");
          else addSys("هنبلّغ صاحب المتجر بالمحادثة دي.");
        })
        .catch(function () { addSys("مش قادر أبعت التنبيه دلوقتي — المحادثة محفوظة على جهازك."); });
    } else {
      addSys("المحادثة محفوظة على الجهاز ده. صاحب المتجر هيرد عليك لما يتصل.");
    }
  }

  /* ---------- مطابقة السؤال بقاعدة المعرفة (من غير موديل) ---------- */
  var STOP = { "في":1,"من":1,"على":1,"عن":1,"الى":1,"هو":1,"هي":1,"انا":1,"انت":1,"هل":1,"مع":1,"لو":1,"كان":1,"ده":1,"دي":1,"دا":1,"اللي":1,"او":1,"بس":1,"يعني":1,"ممكن":1,"عايز":1,"عاوز":1,"فيه":1,"فيها":1,"ايه":1,"يكون":1,"ولا":1,"كل":1,"ما":1,"عندكم":1,"عندك":1,"ليه":1,"ازاي":1,"ال":1,"هنا":1,"بعد":1,"قبل":1 };
  var SYN = { "بيفتح":"مواعيد","فاتح":"مواعيد","بتفتحوا":"مواعيد","تفتحوا":"مواعيد","بتقفلوا":"مواعيد","تقفلوا":"مواعيد","يقفل":"مواعيد","مقفول":"مواعيد","شغال":"مواعيد","امتي":"مواعيد","امتى":"مواعيد","المواعيد":"مواعيد","مواعيد":"مواعيد","الساعه":"مواعيد",
    "بكام":"سعر","سعر":"سعر","اسعار":"سعر","تكلفه":"سعر","سعره":"سعر","بكام؟":"سعر",
    "استرجاع":"استرجاع","ارجاع":"استرجاع","ترجيع":"استرجاع","استبدال":"استرجاع","مرتجع":"استرجاع","ارجع":"استرجاع","ترجع":"استرجاع",
    "توصيل":"توصيل","شحن":"توصيل","بيوصل":"توصيل","يوصل":"توصيل","توصيله":"توصيل","بتوصلوا":"توصيل","توصلوا":"توصيل","بتوصل":"توصيل","نوصل":"توصيل","هنوصل":"توصيل",
    "ضمان":"ضمان","عنوان":"عنوان","فين":"عنوان","مكان":"عنوان","مكانكم":"عنوان" };

  function norm(s) {
    return String(s || "")
      .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
      .replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/ؤ/g, "و").replace(/ئ/g, "ي")
      .replace(/[٠-٩]/g, function (d) { return String("٠١٢٣٤٥٦٧٨٩".indexOf(d)); })
      .toLowerCase();
  }
  function tokens(s) {
    return norm(s).split(/[^\u0621-\u064A0-9a-z]+/).filter(function (t) { return t && t.length >= 2 && !STOP[t]; })
      .map(function (t) { return SYN[t] || t; })
      .map(function (t) { return (t.length > 4 && t.indexOf("\u0627\u0644") === 0) ? t.slice(2) : t; })
      .map(function (t) { return SYN[t] || t; })
      .map(function (t) {
        if (t.length > 5 && t.indexOf("\u0644\u0644") === 0) return t.slice(2);
        if (t.length > 4 && t.indexOf("\u0627\u0644") === 0) return t.slice(2);
        return t;
      })
      .map(function (t) { return SYN[t] || t; });
  }
  function rowScore(qt, row) {
    var set = {};
    tokens((row.title || "") + " " + (row.kind || "") + " " + (row.body || "")).forEach(function (t) { set[t] = 1; });
    var s = 0;
    qt.forEach(function (t) {
      if (set[t]) { s += 2; return; }
      for (var k in set) { if (k.indexOf(t) === 0 || t.indexOf(k) === 0) { s += 1; break; } }
    });
    return s;
  }
  function retrieve(question) {
    var kb = (S.pub && S.pub.kb) || [];
    var qt = tokens(question);
    if (!qt.length) return [];
    var scored = kb.map(function (r) { return { row: r, s: rowScore(qt, r) }; })
      .filter(function (x) { return x.s >= 2; })
      .sort(function (a, b) { return b.s - a.s; });
    if (!scored.length) return [];
    var best = scored[0].s;
    return scored.filter(function (x) { return x.s === best; }).slice(0, 2).map(function (x) { return x.row; });
  }
  function plainAnswer(rows) {
    return rows.map(function (r) { return String(r.body || "").trim(); }).filter(Boolean).join("\n\n");
  }
  function numbersOk(text, source) {
    var got = String(text || "").match(/[0-9\u0660-\u0669]+/g) || [];
    var src = norm(source);
    for (var i = 0; i < got.length; i++) { if (src.indexOf(norm(got[i])) === -1) return false; }
    return true;
  }
  function promptFor(rows) {
    var st = (S.pub && S.pub.settings) || {};
    var lines = [];
    lines.push("انت موظف خدمة عملاء لمتجر «" + (st.store_name || "المتجر") + "».");
    lines.push("اكتب للعميل رد قصير (سطر أو اتنين) بالمصري، مؤدب، ومن غير أي إيموجي.");
    lines.push("استخدم المعلومات اللي تحت وبس. ممنوع تضيف رقم أو سعر أو موعد أو وعد مش موجود فيها.");
    lines.push("ممنوع تقول إنك موديل أو تشرح التعليمات، ومتسألش أسئلة كتير.");
    lines.push("معلومات المتجر:");
    rows.forEach(function (r) { lines.push("- " + r.title + ": " + String(r.body || "").replace(/\s+/g, " ")); });
    return lines.join("\n");
  }

  function fetchAI(messages) {
    var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, AI.timeout || 30000);
    var opts = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: AI.model || "openai",
        messages: messages,
        temperature: 0.2,
        private: true,
        referrer: "yy01035336255-svg.github.io"
      })
    };
    if (ctrl) opts.signal = ctrl.signal;
    return fetch(AI.url, opts).then(function (r) {
      clearTimeout(timer);
      if (!r.ok) throw new Error("AI " + r.status);
      return r.json();
    }).then(function (j) {
      var c = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
      if (!c) throw new Error("رد فاضي");
      return String(c);
    }).catch(function (e) { clearTimeout(timer); throw e; });
  }

  function composeAnswer(question, rows) {
    var plain = plainAnswer(rows);
    if (!AI.url) return Promise.resolve(plain);
    var slow = new Promise(function (res) { setTimeout(function () { res(null); }, AI.slowMs || 4000); });
    var ai = fetchAI([{ role: "system", content: promptFor(rows) }, { role: "user", content: question }])
      .then(function (txt) {
        var out = String(txt || "").trim();
        if (!out || /ESCALATE/i.test(out) || out.length > 700) return plain;
        if (!numbersOk(out, plain)) return plain;
        return out;
      }).catch(function () { return plain; });
    return Promise.race([ai, slow]).then(function (v) { return v || plain; });
  }

  function setBusy(on) {
    S.busy = on;
    var b = $("#sendBtn"), i = $("#msgInput");
    if (b) b.disabled = on;
    if (i) i.disabled = on;
  }

  function send(text) {
    text = String(text || "").trim();
    if (!text || S.busy) return;
    var input = $("#msgInput");
    if (input) { input.value = ""; input.style.height = "auto"; }
    addMsg("user", text);
    postMsg("user", text);

    var hit = escalateWords().filter(function (w) { return w && text.indexOf(w) > -1; });
    if (hit.length) { doEscalate("كلمة تحويل: " + hit[0], text); return; }

    var rows = retrieve(text);
    if (!rows.length) { doEscalate("سؤال مش في قاعدة المعرفة", text); return; }

    setBusy(true);
    var bubble = addTyping();
    composeAnswer(text, rows).then(function (out) {
      if (bubble && bubble.parentNode) bubble.parentNode.removeChild(bubble);
      var answer = String(out || "").trim() || plainAnswer(rows);
      addMsg("ai", answer);
      postMsg("ai", answer);
    }).catch(function () {
      if (bubble && bubble.parentNode) bubble.parentNode.removeChild(bubble);
      var plain = plainAnswer(rows);
      addMsg("ai", plain);
      postMsg("ai", plain);
    }).then(function () { setBusy(false); });
  }

  function paintPublic() {
    var st = (S.pub && S.pub.settings) || {};
    var name = $("#storeName");
    if (name && st.store_name) name.textContent = st.store_name;
    if (st.store_name) document.title = st.store_name + " — خدمة العملاء";
    var log = $("#chatLog");
    if (log && !log.childNodes.length) {
      addMsg("ai", st.welcome || "أهلاً بيك. اسألني عن أي حاجة في المتجر وأنا أرد عليك.", true);
    }
  }

  function bootChat() {
    if (S.hist.length) S.hist.forEach(function (m) { addMsg(m.role === "ai" ? "ai" : "user", m.body, true); });
    paintPublic();
    ensureChat();
  }

  /* ------------------------------ اللوحة ------------------------------ */
  function showAdmin(on) {
    $("#viewChat").hidden = !!on;
    $("#viewAdmin").hidden = !on;
    if (on) { if (S.code) verifyCode(true); else showLock(); }
    else stopPoll();
    window.scrollTo(0, 0);
  }

  function showLock() {
    $("#lock").hidden = false;
    $("#adminBody").hidden = true;
    var hasCode = !!(S.pub && S.pub.settings && S.pub.settings.has_code);
    $("#lockTitle").textContent = hasCode ? "لوحة المالك" : "أول مرة — اعمل كود";
    $("#lockHint").textContent = hasCode
      ? "اكتب كود الدخول بتاعك."
      : "اختار كود دخول ٦ حروف على الأقل (أرقام أو حروف). ده اللي هتدخل بيه اللوحة بعد كده.";
    $("#codeBtn").textContent = hasCode ? "دخول" : "حفظ الكود";
    lockMsg("");
    var inp = $("#codeInput");
    inp.value = "";
    inp.type = "password";
    inp.focus();
  }

  function lockMsg(text, ok) {
    var m = $("#codeMsg");
    if (!m) return;
    m.textContent = text || "";
    m.className = "lock__msg" + (text ? (ok ? " ok" : " bad") : "");
  }

  function submitCode() {
    var val = String($("#codeInput").value || "").trim();
    var hasCode = !!(S.pub && S.pub.settings && S.pub.settings.has_code);
    if (!val) { lockMsg("اكتب الكود الأول.", false); return; }
    if (!hasCode) {
      if (val.length < 6) { lockMsg("الكود لازم ٦ حروف على الأقل.", false); return; }
      $("#codeBtn").disabled = true;
      rpc("support_admin_init", { p_code: val }).then(function (d) {
        $("#codeBtn").disabled = false;
        if (d && d.ok) {
          if (S.pub && S.pub.settings) S.pub.settings.has_code = true;
          S.code = val;
          try { sessionStorage.setItem(SS_CODE, val); } catch (e) {}
          lockMsg("تم. الكود ده هو دخولك من دلوقتي.", true);
          openAdmin();
        } else {
          lockMsg(d && d.error === "exists" ? "فيه كود متسجل بالفعل — اكتبه." : "مش عارف أحفظ الكود دلوقتي.", false);
        }
      }).catch(function () { $("#codeBtn").disabled = false; lockMsg("مفيش اتصال — جرّب تاني.", false); });
      return;
    }
    verifyCode(false, val);
  }

  function verifyCode(silent, val) {
    var code = val || S.code;
    if (!code) { showLock(); return; }
    $("#codeBtn").disabled = true;
    rpc("support_admin_check", { p_code: code }).then(function (d) {
      $("#codeBtn").disabled = false;
      if (d && d.ok) {
        S.code = code;
        try { sessionStorage.setItem(SS_CODE, code); } catch (e) {}
        openAdmin();
      } else {
        S.code = "";
        try { sessionStorage.removeItem(SS_CODE); } catch (e) {}
        showLock();
        if (!silent) {
          var e = d && d.error;
          lockMsg(e === "locked" ? "محاولات كتير — استنى دقيقة وجرّب تاني." : e === "no_code" ? "لسه مفيش كود — اعمله من الأول." : "الكود غلط.", false);
        }
      }
    }).catch(function () {
      $("#codeBtn").disabled = false;
      if (S.code) openAdmin();
      else showLock();
    });
  }

  function openAdmin() {
    $("#lock").hidden = true;
    $("#adminBody").hidden = false;
    loadAdmin();
    startPoll();
  }

  function stopPoll() { if (S.timer) { clearInterval(S.timer); S.timer = null; } }
  function startPoll() {
    stopPoll();
    S.timer = setInterval(function () {
      if (document.hidden) return;
      if ($("#viewAdmin") && !$("#viewAdmin").hidden) loadAdmin(true);
    }, (CFG.pollSeconds || 30) * 1000);
  }

  function loadAdmin(quiet) {
    if (!S.code) return;
    rpc("support_admin_data", { p_code: S.code }).then(function (d) {
      if (!d || !d.ok) {
        if (!quiet) {
          S.code = "";
          try { sessionStorage.removeItem(SS_CODE); } catch (e) {}
          showLock();
          lockMsg("الكود اتغير — ادخل بالكود الجديد.", false);
        }
        return;
      }
      setNet(true);
      S.admin = d;
      renderAdmin();
    }).catch(function () { setNet(false); if (!quiet) renderAdmin(); });
  }

  function badge(n) {
    var b = $("#alertCount");
    if (b) b.textContent = String(n || 0);
    var base = ((S.pub && S.pub.settings && S.pub.settings.store_name) || "خدمة العملاء");
    document.title = (n ? "(" + n + ") " : "") + base + " — اللوحة";
  }

  function fmt(iso) {
    if (!iso) return "";
    try { return new Date(iso).toLocaleString("ar-EG", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); }
    catch (e) { return ""; }
  }

  function renderAdmin() {
    var d = S.admin;
    if (!d) return;
    var counts = d.counts || {};
    badge(counts.alerts_new || 0);

    var al = $("#alertList");
    al.textContent = "";
    var alerts = d.alerts || [];
    if (!alerts.length) al.appendChild(el("div", "empty", "مفيش تنبيهات. كل الأسئلة اتجاوبت من قاعدة المعرفة."));
    alerts.forEach(function (a) {
      var card = el("div", "card");
      var top = el("div", "card__top");
      top.appendChild(el("p", "card__title", a.reason || "محتاج تدخّل"));
      top.appendChild(el("span", "pill" + (a.seen ? " pill--ok" : " pill--hot"), a.seen ? "اتشاف" : "جديد"));
      card.appendChild(top);
      card.appendChild(el("p", "card__meta", fmt(a.created_at)));
      if (a.snippet) card.appendChild(el("p", "card__body", "«" + a.snippet + "»"));
      var acts = el("div", "card__actions");
      var open = el("button", "btn btn--solid btn--sm", "افتح المحادثة");
      open.type = "button";
      open.addEventListener("click", function () { openChat(a.chat_id, a.id); });
      acts.appendChild(open);
      if (!a.seen) {
        var done = el("button", "btn btn--ghost btn--sm", "تم");
        done.type = "button";
        done.addEventListener("click", function () {
          rpc("support_alert_seen", { p_code: S.code, p_id: a.id }).then(function () { loadAdmin(); }).catch(function () {});
        });
        acts.appendChild(done);
      }
      card.appendChild(acts);
      al.appendChild(card);
    });

    var cl = $("#chatList");
    cl.textContent = "";
    var chats = d.chats || [];
    if (!chats.length) cl.appendChild(el("div", "empty", "لسه مفيش محادثات."));
    chats.forEach(function (c) {
      var card = el("div", "card");
      var top = el("div", "card__top");
      top.appendChild(el("p", "card__title", c.visitor ? c.visitor : "عميل"));
      top.appendChild(c.needs_human ? el("span", "pill pill--hot", "محتاج رد") : el("span", "pill", (c.msgs || 0) + " رسالة"));
      card.appendChild(top);
      card.appendChild(el("p", "card__meta", fmt(c.last_at)));
      if (c.last) card.appendChild(el("p", "card__body", "آخر رسالة: " + c.last));
      var acts = el("div", "card__actions");
      var open = el("button", "btn btn--ghost btn--sm", "افتح");
      open.type = "button";
      open.addEventListener("click", function () { openChat(c.id, null); });
      acts.appendChild(open);
      card.appendChild(acts);
      cl.appendChild(card);
    });

    var kl = $("#kbList");
    kl.textContent = "";
    var kb = d.kb || [];
    if (!kb.length) kl.appendChild(el("div", "empty", "قاعدة المعرفة فاضية. ضيف أول معلومة عن المتجر."));
    kb.forEach(function (r) {
      var card = el("div", "card");
      var top = el("div", "card__top");
      top.appendChild(el("p", "card__title", r.title));
      top.appendChild(el("span", "pill" + (r.active ? "" : " pill--hot"), r.kind || "عام"));
      card.appendChild(top);
      card.appendChild(el("p", "card__body", r.body));
      var acts = el("div", "card__actions");
      var edit = el("button", "btn btn--ghost btn--sm", "تعديل");
      edit.type = "button";
      edit.addEventListener("click", function () { kbForm(r); });
      acts.appendChild(edit);
      var tog = el("button", "btn btn--ghost btn--sm", r.active ? "إيقاف" : "تشغيل");
      tog.type = "button";
      tog.addEventListener("click", function () {
        rpc("support_kb_save", { p_code: S.code, p_id: r.id, p_kind: r.kind, p_title: r.title, p_body: r.body, p_active: !r.active })
          .then(function () { loadAdmin(); }).catch(function () {});
      });
      acts.appendChild(tog);
      var del = el("button", "btn btn--ghost btn--sm", "مسح");
      del.type = "button";
      del.addEventListener("click", function () {
        if (!window.confirm("تمسح «" + r.title + "»؟")) return;
        rpc("support_kb_delete", { p_code: S.code, p_id: r.id }).then(function () { loadAdmin(); }).catch(function () {});
      });
      acts.appendChild(del);
      card.appendChild(acts);
      kl.appendChild(card);
    });

    var st = d.settings || {};
    if (document.activeElement !== $("#setName")) $("#setName").value = st.store_name || "";
    if (document.activeElement !== $("#setWelcome")) $("#setWelcome").value = st.welcome || "";
    if (document.activeElement !== $("#setWords")) $("#setWords").value = (st.escalate_words || []).join(", ");
    $("#aiNote").textContent = "الردود بتتولّد من قاعدة المعرفة عبر مزوّد مجاني مفتوح المصدر (Pollinations). مفيش مفتاح ولا فلوس.";
  }

  /* ---------- الأسئلة الشائعة: ٦ أسئلة → بنود جاهزة ---------- */
  var WIZ = [
    { kind: "عام", title: "اسم المتجر", q: "اسم المتجر إيه؟ (الاسم اللي العميل يعرفه)" },
    { kind: "منتجات", title: "المنتجات", q: "بتبيع إيه؟ اكتب أهم المنتجات أو الخدمات." },
    { kind: "أسعار", title: "الأسعار", q: "الأسعار إزاي؟ اكتب أمثلة: «كذا بكذا جنيه»." },
    { kind: "توصيل", title: "التوصيل", q: "التوصيل إزاي؟ المناطق، المدة، وفيه رسوم؟" },
    { kind: "سياسة", title: "الاسترجاع والاستبدال", q: "سياسة الاسترجاع والاستبدال؟ المدة والشروط." },
    { kind: "مواعيد", title: "مواعيد العمل", q: "مواعيد العمل؟ الأيام والأوقات." }
  ];
  var wiz = { i: 0, answers: [] };

  function arNum(n) { return String(n).replace(/[0-9]/g, function (d) { return "٠١٢٣٤٥٦٧٨٩"[+d]; }); }
  function wizOpen() {
    wiz = { i: 0, answers: [] };
    $("#wizardBox").hidden = false;
    $("#kbEditor").hidden = true;
    $("#kbNote").textContent = "";
    wizPaint();
  }
  function wizPaint() {
    var q = WIZ[wiz.i];
    $("#wizStep").textContent = arNum(wiz.i + 1) + " من " + arNum(WIZ.length);
    $("#wizQ").textContent = q.q;
    $("#wizA").value = "";
    $("#wizMsg").textContent = "";
    $("#wizMsg").className = "lock__msg";
    $("#wizA").focus();
  }
  function wizStep(skip) {
    var val = String($("#wizA").value || "").trim();
    if (!skip && !val) { $("#wizMsg").textContent = "اكتب إجابة، أو دوس «تخطي»."; $("#wizMsg").className = "lock__msg bad"; return; }
    wiz.answers.push({ kind: WIZ[wiz.i].kind, title: WIZ[wiz.i].title, body: skip ? "" : val });
    wiz.i++;
    if (wiz.i < WIZ.length) { wizPaint(); return; }
    wizSave();
  }
  function wizClose() { $("#wizardBox").hidden = true; }
  function wizSave() {
    var items = wiz.answers.filter(function (a) { return a.body; });
    if (!items.length) {
      wizClose();
      $("#kbNote").textContent = "مفيش إجابات اتحفظت.";
      return;
    }
    $("#wizNext").disabled = true;
    $("#wizMsg").textContent = "بيتحفظ…";
    $("#wizMsg").className = "lock__msg";
    var i = 0, ok = 0;
    function step() {
      if (i >= items.length) {
        $("#wizNext").disabled = false;
        wizClose();
        loadAdmin(true);
        loadPublic();
        $("#kbNote").textContent = "اتحفظت " + arNum(ok) + " معلومة في قاعدة المعرفة. تقدر تعدّل أي واحدة تحت.";
        return;
      }
      var it = items[i++];
      rpc("support_kb_save", { p_code: S.code, p_id: null, p_kind: it.kind, p_title: it.title, p_body: it.body, p_active: true })
        .then(function (d) { if (d && d.ok) ok++; step(); })
        .catch(function () { step(); });
    }
    step();
  }

  var editing = null;
  function kbForm(row) {
    editing = row || null;
    $("#kbEditor").hidden = false;
    $("#wizardBox").hidden = true;
    $("#kbKind").value = (row && row.kind) || "عام";
    $("#kbTitle").value = (row && row.title) || "";
    $("#kbBody").value = (row && row.body) || "";
    $("#kbMsg").textContent = "";
    $("#kbTitle").focus();
  }

  function saveKb() {
    var title = String($("#kbTitle").value || "").trim();
    var body = String($("#kbBody").value || "").trim();
    if (!title || !body) { $("#kbMsg").textContent = "العنوان والمعلومة مطلوبين."; $("#kbMsg").className = "lock__msg bad"; return; }
    $("#kbSave").disabled = true;
    rpc("support_kb_save", {
      p_code: S.code, p_id: editing ? editing.id : null,
      p_kind: $("#kbKind").value, p_title: title, p_body: body, p_active: true
    }).then(function (d) {
      $("#kbSave").disabled = false;
      if (d && d.ok) {
        $("#kbEditor").hidden = true;
        $("#kbMsg").textContent = "";
        loadAdmin();
        loadPublic();
      } else { $("#kbMsg").textContent = "مش عارف أحفظ — جرّب تاني."; $("#kbMsg").className = "lock__msg bad"; }
    }).catch(function () { $("#kbSave").disabled = false; $("#kbMsg").textContent = "مفيش اتصال."; $("#kbMsg").className = "lock__msg bad"; });
  }

  function openChat(chatId, alertId) {
    if (!chatId) return;
    if (alertId) rpc("support_alert_seen", { p_code: S.code, p_id: alertId }).then(function () { loadAdmin(true); }).catch(function () {});
    $all(".panel").forEach(function (p) { p.classList.remove("is-on"); p.hidden = true; });
    var one = $("#panelOne");
    one.hidden = false;
    one.classList.add("is-on");
    var log = $("#oneLog");
    log.textContent = "";
    $("#oneTitle").textContent = "المحادثة";
    rpc("support_admin_chat", { p_code: S.code, p_chat: chatId }).then(function (d) {
      if (!d || !d.ok) { log.appendChild(el("div", "empty", "مش قادر أفتح المحادثة.")); return; }
      $("#oneTitle").textContent = (d.visitor ? d.visitor : "عميل") + (d.needs_human ? " — محتاج رد" : "");
      (d.msgs || []).forEach(function (m) {
        var kind = m.role === "user" ? "me" : m.role === "ai" ? "ai" : "sys";
        var wrap = el("div", "msg msg--" + kind);
        wrap.appendChild(el("div", "msg__b", m.body));
        wrap.appendChild(el("div", "msg__t", fmt(m.created_at)));
        log.appendChild(wrap);
      });
      log.scrollTop = log.scrollHeight;
    }).catch(function () { log.appendChild(el("div", "empty", "مفيش اتصال.")); });
  }

  function switchTab(name) {
    $all(".tab").forEach(function (t) {
      var on = t.getAttribute("data-tab") === name;
      t.classList.toggle("is-on", on);
      t.setAttribute("aria-selected", on ? "true" : "false");
    });
    ["alerts", "chats", "kb", "settings"].forEach(function (n) {
      var p = $("#panel" + n.charAt(0).toUpperCase() + n.slice(1));
      if (!p) return;
      p.classList.toggle("is-on", n === name);
      p.hidden = n !== name;
    });
    var one = $("#panelOne");
    if (one) { one.hidden = true; one.classList.remove("is-on"); }
  }

  /* ------------------------------ ربط الأحداث ------------------------------ */
  function wire() {
    $("#adminBtn").addEventListener("click", function () { showAdmin(true); });
    $("#backBtn").addEventListener("click", function () { showAdmin(false); });
    $("#codeBtn").addEventListener("click", submitCode);
    $("#codeInput").addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); submitCode(); } });

    $("#composer").addEventListener("submit", function (e) { e.preventDefault(); send($("#msgInput").value); });
    var ta = $("#msgInput");
    ta.addEventListener("input", function () {
      ta.style.height = "auto";
      ta.style.height = Math.min(120, ta.scrollHeight) + "px";
    });
    ta.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(ta.value); }
    });
    $all("#quickRow button").forEach(function (b) {
      b.addEventListener("click", function () {
        if (b.getAttribute("data-human")) {
          addMsg("user", b.textContent);
          postMsg("user", b.textContent);
          doEscalate("العميل طلب حد بشري", b.textContent);
          return;
        }
        send(b.getAttribute("data-q") || b.textContent);
      });
    });

    $all(".tab").forEach(function (t) {
      t.addEventListener("click", function () { switchTab(t.getAttribute("data-tab")); });
    });
    $("#refreshAlerts").addEventListener("click", function () { loadAdmin(); });
    $("#refreshChats").addEventListener("click", function () { loadAdmin(); });
    $("#kbNew").addEventListener("click", function () { kbForm(null); });
    $("#kbWizard").addEventListener("click", wizOpen);
    $("#wizNext").addEventListener("click", function () { wizStep(false); });
    $("#wizSkip").addEventListener("click", function () { wizStep(true); });
    $("#wizCancel").addEventListener("click", wizClose);
    $("#kbCancel").addEventListener("click", function () { $("#kbEditor").hidden = true; });
    $("#kbSave").addEventListener("click", saveKb);
    $("#oneBack").addEventListener("click", function () { switchTab("alerts"); loadAdmin(true); });

    $("#setSave").addEventListener("click", function () {
      var words = String($("#setWords").value || "").split(/[,،]/).map(function (s) { return s.trim(); }).filter(Boolean);
      rpc("support_settings_save", {
        p_code: S.code,
        p_store: String($("#setName").value || "").trim(),
        p_welcome: String($("#setWelcome").value || "").trim(),
        p_words: words
      }).then(function (d) {
        var m = $("#setMsg");
        m.textContent = d && d.ok ? "اتحفظ." : "مش عارف أحفظ.";
        m.className = "lock__msg " + (d && d.ok ? "ok" : "bad");
        if (d && d.ok) { loadAdmin(true); loadPublic(); }
      }).catch(function () { $("#setMsg").textContent = "مفيش اتصال."; });
    });

    $("#codeChange").addEventListener("click", function () {
      var nc = String($("#newCode").value || "").trim();
      var m = $("#codeMsg");
      if (nc.length < 6) { m.textContent = "الكود الجديد لازم ٦ حروف على الأقل."; m.className = "lock__msg bad"; return; }
      rpc("support_set_code", { p_old: S.code, p_new: nc }).then(function (d) {
        if (d && d.ok) {
          S.code = nc;
          try { sessionStorage.setItem(SS_CODE, nc); } catch (e) {}
          m.textContent = "الكود اتغير. احفظه في مكان آمن.";
          m.className = "lock__msg ok";
          $("#newCode").value = "";
        } else { m.textContent = "مش عارف أغير الكود."; m.className = "lock__msg bad"; }
      }).catch(function () { m.textContent = "مفيش اتصال."; m.className = "lock__msg bad"; });
    });

    $("#adminExit").addEventListener("click", function () {
      S.code = "";
      try { sessionStorage.removeItem(SS_CODE); } catch (e) {}
      stopPoll();
      showAdmin(false);
    });

    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && $("#viewAdmin") && !$("#viewAdmin").hidden) loadAdmin(true);
    });
  }

  /* ------------------------------ تشغيل ------------------------------ */
  function loadPublic() {
    return rpc("support_public").then(function (d) {
      if (d && d.settings) { S.pub = d; jset(LS_PUB, d); setNet(true); }
      paintPublic();
      return d;
    }).catch(function () { setNet(false); return null; });
  }

  function start() {
    wire();
    bootChat();
    loadPublic();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
