(function () {
  "use strict";

  var cfg = window.APP_CONFIG || {};
  var client = null;
  var session = null;
  var profile = null;
  var mode = "signin";
  var currentView = "home";
  var profileTab = "pins";
  var busy = false;
  var chosenFile = null;
  var currentPin = null;
  var likesTableOk = true;
  var searchTimer = null;

  var $ = function (sel) { return document.querySelector(sel); };
  var $$ = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };

  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function show(id) {
    ["screen-setup", "screen-auth", "screen-app"].forEach(function (s) {
      var el = document.getElementById(s);
      if (el) el.hidden = (s !== id);
    });
  }

  function hideSplash() {
    var s = document.getElementById("splash");
    if (s && !s.classList.contains("is-gone")) {
      setTimeout(function () { s.classList.add("is-gone"); }, 320);
    }
  }

  var toastTimer = null;
  function toast(msg) {
    var el = $("#toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 2400);
  }

  function alertBox(el, msg) {
    if (!el) return;
    if (!msg) { el.hidden = true; el.textContent = ""; return; }
    el.textContent = msg;
    el.hidden = false;
  }

  function setBusy(btn, on) {
    var label = btn.querySelector(".btn-label");
    var spin = btn.querySelector(".spinner");
    btn.disabled = !!on;
    if (label) label.hidden = !!on;
    if (spin) spin.hidden = !on;
  }

  /* ---------------- errors ---------------- */
  function friendlyError(err) {
    var m = (err && (err.message || err.error_description || err.msg)) || "";
    var code = (err && (err.code || err.error_code)) || "";
    var low = m.toLowerCase();
    if (low.indexOf("invalid login credentials") >= 0 || code === "invalid_credentials") return "الإيميل أو الباسورد غلط. اتأكد وجرب تاني.";
    if (low.indexOf("email not confirmed") >= 0) return "لازم تأكد الإيميل الأول. بص على صندوق الوارد بتاعك واضغط لينك التأكيد.";
    if (low.indexOf("already registered") >= 0 || code === "user_already_exists") return "الإيميل ده معمول بيه حساب قبل كده. جرّب تسجيل الدخول.";
    if (low.indexOf("password should be at least") >= 0 || code === "weak_password") return "الباسورد قصير. لازم ٦ حروف أو أكتر.";
    if (low.indexOf("invalid email") >= 0 || code === "email_address_invalid") return "الإيميل ده مش صحيح. اكتبه تاني.";
    if (low.indexOf("rate limit") >= 0 || code === "over_email_send_rate_limit") return "محاولات كتير في وقت قصير. استنى شوية وجرب تاني.";
    if (low.indexOf("failed to fetch") >= 0 || low.indexOf("networkerror") >= 0 || low.indexOf("load failed") >= 0) return "مفيش اتصال بالنت، أو السيرفر مش راد. اتأكد من الشبكة وجرب تاني.";
    if (code === "23505" || low.indexOf("duplicate key") >= 0) return "الاسم ده مستخدم قبل كده، جرّب غيره.";
    if (low.indexOf("row-level security") >= 0 || code === "42501") return "مش مسموح بالعملية دي على قاعدة البيانات. راجع سياسات RLS.";
    if (low.indexOf("bucket not found") >= 0) return "مكان تخزين الصور مش متظبط (bucket اسمه pins). نفّذ schema.sql تاني.";
    if (low.indexOf("payload too large") >= 0 || low.indexOf("maximum allowed size") >= 0) return "الصورة كبيرة أوي. جرّب صورة أصغر.";
    if (code === "PGRST205" || code === "42P01" || low.indexOf("does not exist") >= 0) return "الجدول المطلوب مش موجود في قاعدة البيانات.";
    return m || "حصلت مشكلة. جرب تاني.";
  }

  /* ---------------- auth ---------------- */
  function setMode(next) {
    mode = next;
    $$("#auth-seg .seg-btn").forEach(function (b) { b.classList.toggle("is-on", b.dataset.mode === next); });
    $("#f-name").hidden = next !== "signup";
    $("#f-username").hidden = next !== "signup";
    $("#btn-submit .btn-label").textContent = next === "signup" ? "إنشاء الحساب" : "دخول";
    $("#in-password").setAttribute("autocomplete", next === "signup" ? "new-password" : "current-password");
    alertBox($("#auth-error"), "");
    alertBox($("#auth-notice"), "");
  }

  function validEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v); }
  function validUsername(v) { return /^[a-z0-9_]{3,20}$/.test(v); }

  function sanitizeUsername(s) {
    var out = String(s || "").toLowerCase().replace(/[^a-z0-9_]/g, "");
    if (out.length < 3) out = "pin" + Math.floor(1000 + Math.random() * 9000);
    return out.slice(0, 20);
  }

  async function onSubmitAuth(ev) {
    ev.preventDefault();
    if (busy) return;
    var email = $("#in-email").value.trim();
    var password = $("#in-password").value;
    var name = $("#in-name").value.trim();
    var username = $("#in-username").value.trim().toLowerCase();
    var btn = $("#btn-submit");
    alertBox($("#auth-error"), "");
    alertBox($("#auth-notice"), "");

    if (!validEmail(email)) { alertBox($("#auth-error"), "اكتب إيميل صحيح."); return; }
    if (password.length < 6) { alertBox($("#auth-error"), "الباسورد لازم ٦ حروف على الأقل."); return; }
    if (mode === "signup") {
      if (name.length < 2) { alertBox($("#auth-error"), "اكتب اسمك."); return; }
      if (!validUsername(username)) { alertBox($("#auth-error"), "اسم المستخدم لازم حروف إنجليزي صغيرة أو أرقام أو _، من ٣ لـ ٢٠ حرف."); return; }
    }

    busy = true;
    setBusy(btn, true);
    try {
      if (mode === "signin") {
        var res = await client.auth.signInWithPassword({ email: email, password: password });
        if (res.error) throw res.error;
        await afterAuth(res.data.session);
      } else {
        var up = await client.auth.signUp({ email: email, password: password, options: { data: { display_name: name, username: username } } });
        if (up.error) throw up.error;
        if (up.data && up.data.session) {
          await afterAuth(up.data.session);
        } else if (cfg.REQUIRE_EMAIL_CONFIRMATION === true) {
          alertBox($("#auth-notice"), "الحساب اتعمل. بعتنا لينك تأكيد على " + email + " — اضغط عليه وارجع سجّل دخول.");
          setMode("signin");
          $("#in-email").value = email;
          $("#in-password").value = "";
        } else {
          var direct = await client.auth.signInWithPassword({ email: email, password: password });
          if (direct.data && direct.data.session) {
            await afterAuth(direct.data.session);
          } else {
            alertBox($("#auth-notice"), "الحساب اتعمل. تقدر تدخل بيه دلوقتي من تاب تسجيل الدخول.");
            setMode("signin");
            $("#in-email").value = email;
            $("#in-password").value = "";
          }
        }
      }
    } catch (err) {
      alertBox($("#auth-error"), friendlyError(err));
    } finally {
      busy = false;
      setBusy(btn, false);
    }
  }

  async function afterAuth(s) {
    session = s;
    if (!s || !s.user) { show("screen-auth"); return; }
    await loadProfile(s.user);
    show("screen-app");
    renderProfile();
    go("home");
    hideSplash();
  }

  async function loadProfile(user) {
    var res = await client.from("profiles").select("*").eq("id", user.id).maybeSingle();
    if (res.error) throw res.error;
    if (res.data) { profile = res.data; return profile; }
    var meta = (user.user_metadata || {});
    var row = {
      id: user.id,
      display_name: meta.display_name || (user.email || "").split("@")[0],
      username: meta.username ? sanitizeUsername(meta.username) : sanitizeUsername((user.email || "").split("@")[0])
    };
    var ins = await client.from("profiles").insert(row).select("*").single();
    if (ins.error) {
      if (ins.error.code === "23505") {
        row.username = sanitizeUsername(row.username + Math.floor(10 + Math.random() * 89));
        var again = await client.from("profiles").insert(row).select("*").single();
        if (again.error) throw again.error;
        profile = again.data;
        return profile;
      }
      throw ins.error;
    }
    profile = ins.data;
    return profile;
  }

  function initials(name) {
    var t = String(name || "").trim();
    if (!t) return "؟";
    var parts = t.split(/\s+/);
    if (parts.length > 1) return (parts[0][0] || "") + (parts[1][0] || "");
    return t.slice(0, 2);
  }

  function monthYear(iso) {
    try { return new Intl.DateTimeFormat("ar-EG", { month: "long", year: "numeric" }).format(new Date(iso)); }
    catch (e) { return "—"; }
  }

  function renderProfile() {
    var user = session && session.user;
    if (!user) return;
    var name = (profile && profile.display_name) || (user.user_metadata || {}).display_name || "بدون اسم";
    var uname = (profile && profile.username) || "user";
    $("#profile-name").textContent = name;
    $("#profile-username").textContent = "@" + uname;
    $("#profile-bio").textContent = (profile && profile.bio) || "";
    $("#profile-avatar span").textContent = initials(name);
    $("#btn-top-avatar span").textContent = initials(name);
    $("#stat-pins").textContent = (profile && profile.pins_count) || 0;
    $("#stat-followers").textContent = (profile && profile.followers_count) || 0;
    $("#stat-following").textContent = (profile && profile.following_count) || 0;
    $("#account-email").textContent = user.email || "—";
    $("#account-since").textContent = monthYear((profile && profile.created_at) || user.created_at);
  }

  /* ---------------- pins & likes ---------------- */
  function pinUrl(path) {
    return cfg.SUPABASE_URL.replace(/\/$/, "") + "/storage/v1/object/public/pins/" + path;
  }

  function pinCard(p) {
    return '<button class="pin" type="button" data-pin="' + esc(p.id) + '" data-likes="' + (p.likes_count || 0) + '">' +
      '<img src="' + esc(pinUrl(p.image_path)) + '" alt="' + esc(p.title || "بين") + '" loading="lazy">' +
      '<span class="pin-like" hidden></span>' +
      (p.title ? '<div class="pin-meta">' + esc(p.title) + "</div>" : "") +
      "</button>";
  }

  async function fetchMyLikes(ids) {
    var out = {};
    if (!ids.length || !likesTableOk) return out;
    var r = await client.from("likes").select("pin_id")
      .eq("user_id", session.user.id).in("pin_id", ids);
    if (r.error) {
      if (r.error.code === "PGRST205" || /does not exist/i.test(r.error.message || "")) likesTableOk = false;
      return out;
    }
    (r.data || []).forEach(function (l) { out[l.pin_id] = true; });
    return out;
  }

  function applyLikeBadges(mine) {
    $$(".pin").forEach(function (el) {
      var badge = el.querySelector(".pin-like");
      if (!badge) return;
      var count = parseInt(el.dataset.likes || "0", 10) || 0;
      if (count > 0) {
        badge.textContent = "\u2665 " + count;
        badge.hidden = false;
        badge.classList.toggle("is-on", !!mine[el.dataset.pin]);
      } else {
        badge.hidden = true;
      }
    });
  }

  async function loadFeed() {
    alertBox($("#feed-error"), "");
    var res = await client.from("pins").select("id,user_id,image_path,title,likes_count,created_at")
      .order("created_at", { ascending: false }).limit(60);
    if (res.error) {
      $("#feed").hidden = true;
      $("#feed-empty").hidden = true;
      alertBox($("#feed-error"), friendlyError(res.error));
      return;
    }
    var pins = res.data || [];
    var wrap = $("#feed");
    if (!pins.length) {
      wrap.innerHTML = "";
      wrap.hidden = true;
      $("#feed-empty").hidden = false;
      return;
    }
    $("#feed-empty").hidden = true;
    wrap.hidden = false;
    wrap.innerHTML = pins.map(pinCard).join("");
    applyLikeBadges(await fetchMyLikes(pins.map(function (p) { return p.id; })));
  }

  var PINS_PAGE = 30;
  var myPinsOffset = 0;

  async function loadMyPins(reset) {
    if (!session || !session.user) return;
    var wrap = $("#my-pins");
    var more = $("#btn-more-pins");
    if (reset !== false) {
      myPinsOffset = 0;
      wrap.innerHTML = "";
    }
    var res = await client.from("pins").select("id,user_id,image_path,title,likes_count,created_at")
      .eq("user_id", session.user.id).order("created_at", { ascending: false })
      .range(myPinsOffset, myPinsOffset + PINS_PAGE - 1);
    var rows = res.data || [];
    if (res.error || (!rows.length && myPinsOffset === 0)) {
      wrap.innerHTML = "";
      wrap.hidden = true;
      $("#my-pins-empty").hidden = false;
      more.hidden = true;
      return;
    }
    $("#my-pins-empty").hidden = true;
    wrap.hidden = false;
    wrap.insertAdjacentHTML("beforeend", rows.map(pinCard).join(""));
    myPinsOffset += rows.length;
    more.hidden = rows.length < PINS_PAGE;
    applyLikeBadges(await fetchMyLikes(rows.map(function (p) { return p.id; })));
  }

  /* ---------------- pin detail ---------------- */
  async function openPin(id) {
    var res = await client.from("pins").select("id,user_id,title,description,image_path,likes_count,created_at").eq("id", id).single();
    if (res.error) { toast(friendlyError(res.error)); return; }
    var pin = res.data;
    currentPin = pin;

    var author = null;
    var pr = await client.from("profiles").select("id,username,display_name").eq("id", pin.user_id).maybeSingle();
    if (!pr.error) author = pr.data;

    var mineMap = await fetchMyLikes([pin.id]);
    var info = { count: pin.likes_count || 0, mine: !!mineMap[pin.id] };

    $("#detail-img").src = pinUrl(pin.image_path);
    $("#detail-img").alt = pin.title || "بين";
    $("#detail-title").textContent = pin.title || "";
    $("#detail-desc").textContent = pin.description || "";
    $("#detail-author-name").textContent = (author && author.display_name) || "حساب";
    $("#detail-author-user").textContent = author ? "@" + author.username : "";
    $("#detail-avatar span").textContent = initials((author && author.display_name) || "؟");
    $("#detail-likes").textContent = info.count;
    $("#btn-detail-like").classList.toggle("is-on", !!info.mine);
    $("#btn-detail-like").dataset.liked = info.mine ? "1" : "0";
    $("#btn-detail-del").hidden = !(session && session.user && pin.user_id === session.user.id);
    setImportedUi(false);
    alertBox($("#detail-error"), "");
    $("#pin-detail").hidden = false;
    $("#pin-detail").scrollTop = 0;
    $("#detail-body").scrollTop = 0;
  }

  function closePin() {
    $("#pin-detail").hidden = true;
    currentPin = null;
  }



  /* ---------------- اكتشف: صور مستوردة (مش بينات) ---------------- */
  var SOURCE_LABELS = { commons: "ويكيميديا كومنز", wikimedia: "ويكيميديا كومنز", openverse: "Openverse", artic: "Art Institute of Chicago", met: "The Met", nasa: "NASA", unsplash: "Unsplash", pexels: "Pexels", reddit: "Reddit" };
  var STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2l2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-2.9-5.3 2.9 1.1-6L3.4 9.5l6-.8z"/></svg>';
  var discPage = 0, discItems = {}, discLoaded = false, DISC_PAGE = 30;

  function cleanTitle(t) {
    var x = String(t == null ? "" : t).replace(/\.(jpe?g|png|webp|gif|tiff?|svg)$/i, "").replace(/_/g, " ").replace(/\s+/g, " ").trim();
    if (x.length > 70) x = x.slice(0, 69).replace(/\s+\S*$/, "").trim() + "…";
    return x;
  }
  function sourceLabel(src) { return SOURCE_LABELS[String(src || "").toLowerCase()] || String(src || "مصدر خارجي"); }

  function discCard(it) {
    var ratio = (it.width > 0 && it.height > 0) ? ' style="aspect-ratio:' + it.width + "/" + it.height + '"' : "";
    return '<button class="pin imported" type="button" data-item="' + esc(it.id) + '">' +
      '<img src="' + esc(it.image_url) + '" alt="' + esc(cleanTitle(it.title) || "صورة") + '" loading="lazy" referrerpolicy="no-referrer"' + ratio + ">" +
      '<span class="pin-star" title="صورة مستوردة">' + STAR_SVG + "</span>" +
      (cleanTitle(it.title) ? '<div class="pin-meta">' + esc(cleanTitle(it.title)) + "</div>" : "") +
      (it.credit ? '<div class="pin-credit">' + esc(it.credit) + "</div>" : "") +
      "</button>";
  }

  async function loadDiscover(reset) {
    if (reset) { discPage = 0; $("#discover").innerHTML = ""; }
    alertBox($("#discover-error"), "");
    var from = discPage * DISC_PAGE;
    var res = await client.from("discovered_items")
      .select("id,source,external_id,image_url,title,credit,width,height,created_at")
      .order("created_at", { ascending: false }).range(from, from + DISC_PAGE - 1);
    if (res.error) {
      alertBox($("#discover-error"), friendlyError(res.error));
      return;
    }
    var rows = res.data || [];
    rows.forEach(function (r) { discItems[r.id] = r; });
    $("#discover").insertAdjacentHTML("beforeend", rows.map(discCard).join(""));
    discLoaded = true;
    discPage += 1;
    var any = $("#discover").children.length > 0;
    $("#discover-empty").hidden = any;
    $("#discover").hidden = !any;
    $("#btn-more-disc").hidden = rows.length < DISC_PAGE;
  }

  function setFeedTab(tab) {
    $$("#feed-tabs .seg-btn").forEach(function (b) { b.classList.toggle("is-on", b.dataset.ftab === tab); });
    var disc = tab === "discover";
    $('.view[data-view="home"]').classList.toggle("disc-on", disc);
    $("#discover-wrap").hidden = !disc;
    if (disc && !discLoaded) loadDiscover(true);
  }

  function setImportedUi(on) {
    $("#btn-detail-like").hidden = !!on;
    $("#btn-detail-save").hidden = false;
    $("#btn-act-save").hidden = false;
    if (on) $("#btn-detail-del").hidden = true;
  }

  function openItem(id) {
    var it = discItems[id];
    if (!it) return;
    currentPin = { id: it.id, title: cleanTitle(it.title), imageUrl: it.image_url, imported: true };
    $("#detail-img").src = it.image_url;
    $("#detail-img").alt = cleanTitle(it.title) || "صورة";
    $("#detail-title").textContent = cleanTitle(it.title);
    $("#detail-desc").textContent = "صورة مستوردة من مصدر خارجي، مش من بينات حد في دبّوس.";
    $("#detail-author-name").textContent = sourceLabel(it.source);
    $("#detail-author-user").textContent = it.credit || "";
    $("#detail-avatar span").textContent = "★";
    setImportedUi(true);
    alertBox($("#detail-error"), "");
    $("#pin-detail").hidden = false;
    $("#pin-detail").scrollTop = 0;
    $("#detail-body").scrollTop = 0;
  }

  /* ---------------- إجراءات البين: تحميل / مشاركة / حفظ ---------------- */
  var nativePending = {}, nativeSeq = 0;
  window.__nativeDone = function (id, ok, msg) {
    var r = nativePending[id];
    if (!r) return;
    delete nativePending[id];
    ok ? r.resolve(msg) : r.reject(new Error(msg));
  };
  function hasNative() {
    return !!(window.DabbousNative && typeof window.DabbousNative.saveImage === "function");
  }
  function nativeCall(fn, a, b, c) {
    return new Promise(function (resolve, reject) {
      var id = "n" + (++nativeSeq);
      nativePending[id] = { resolve: resolve, reject: reject };
      try { window.DabbousNative[fn](id, a, b, c || ""); }
      catch (e) { delete nativePending[id]; reject(e); }
    });
  }
  function imgUrlOf(pin) { return pin.imageUrl || pinUrl(pin.image_path); }
  function pinFileName(pin) { return "dabbous-" + String(pin.id).slice(0, 8) + ".jpg"; }

  function openActionSheet() {
    if (!currentPin) return;
    alertBox($("#act-error"), "");
    $("#sheet-actions").hidden = false;
  }
  function closeActionSheet() { $("#sheet-actions").hidden = true; }

  async function fetchPinBlob(pin) {
    var r = await fetch(imgUrlOf(pin), { cache: "no-store" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.blob();
  }

  async function actDownload() {
    var pin = currentPin; if (!pin) return;
    alertBox($("#act-error"), "");
    try {
      if (hasNative()) {
        await nativeCall("saveImage", imgUrlOf(pin), pinFileName(pin));
        closeActionSheet();
        toast("اتحفظت في المعرض (Pictures/Dabbous)");
      } else {
        var blob;
        try { blob = await fetchPinBlob(pin); }
        catch (e) {
          if (pin.imported) { window.open(imgUrlOf(pin), "_blank", "noopener"); closeActionSheet(); return; }
          throw e;
        }
        var a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = pinFileName(pin);
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
        closeActionSheet();
        toast("بدأ التحميل");
      }
    } catch (err) {
      alertBox($("#act-error"), err && err.message === "permission"
        ? "محتاج إذن التخزين عشان أحفظ الصورة."
        : "التحميل فشل. اتأكد من النت وجرب تاني.");
    }
  }

  async function actShare() {
    var pin = currentPin; if (!pin) return;
    alertBox($("#act-error"), "");
    try {
      if (hasNative()) {
        await nativeCall("shareImage", imgUrlOf(pin), pinFileName(pin), pin.title || "");
        closeActionSheet();
        return;
      }
      if (navigator.share) {
        var blob = await fetchPinBlob(pin);
        var file = new File([blob], pinFileName(pin), { type: blob.type || "image/jpeg" });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: pin.title || "دبّوس" });
        } else {
          await navigator.share({ title: pin.title || "دبّوس", url: imgUrlOf(pin) });
        }
        closeActionSheet();
        return;
      }
      await navigator.clipboard.writeText(imgUrlOf(pin));
      closeActionSheet();
      toast("اتنسخ لينك الصورة");
    } catch (err) {
      if (err && err.name === "AbortError") return; /* قفل الشير بنفسه */
      alertBox($("#act-error"), "المشاركة فشلت. جرب تاني.");
    }
  }

  function actSave() { closeActionSheet(); openSaveSheet(); }

  /* ---------------- حذف بين ---------------- */
  function openDeleteSheet() {
    if (!currentPin) return;
    alertBox($("#del-error"), "");
    $("#sheet-del").hidden = false;
  }
  function closeDeleteSheet() { $("#sheet-del").hidden = true; }

  async function doDeletePin() {
    if (!currentPin || busy) return;
    var btn = $("#btn-del-confirm");
    var path = currentPin.image_path;
    var pinId = currentPin.id;
    alertBox($("#del-error"), "");
    busy = true;
    setBusy(btn, true);
    try {
      if (path) {
        var rm = await client.storage.from("pins").remove([path]);
        if (rm.error) throw rm.error;
      }
      var del = await client.from("pins").delete().eq("id", pinId).eq("user_id", session.user.id);
      if (del.error) throw del.error;
      closeDeleteSheet();
      closePin();
      await loadProfile(session.user);
      renderProfile();
      await loadFeed();
      if (currentView === "saved") loadSaved();
      toast("اتحذف البين");
    } catch (err) {
      var msg = friendlyError(err);
      if (/AccessDenied|Unauthorized|not authorized/i.test(String((err && (err.message || err.error)) || ""))) {
        msg = "مش مسموح بمسح الصورة من التخزين. البين زي ما هو، مفيش حاجة اتغيرت.";
      }
      alertBox($("#del-error"), msg);
    } finally {
      busy = false;
      setBusy(btn, false);
    }
  }

  async function toggleLike() {
    if (!currentPin) return;
    var btn = $("#btn-detail-like");
    var liked = btn.dataset.liked === "1";
    btn.disabled = true;
    try {
      if (liked) {
        var del = await client.from("likes").delete()
          .eq("pin_id", currentPin.id).eq("user_id", session.user.id);
        if (del.error) throw del.error;
        btn.dataset.liked = "0";
        btn.classList.remove("is-on");
      } else {
        var ins = await client.from("likes").insert({ pin_id: currentPin.id, user_id: session.user.id });
        if (ins.error) throw ins.error;
        btn.dataset.liked = "1";
        btn.classList.add("is-on");
      }
      var recount = await client.from("pins").select("likes_count").eq("id", currentPin.id).single();
      if (!recount.error) {
        var c = recount.data.likes_count || 0;
        $("#detail-likes").textContent = c;
        currentPin.likes_count = c;
      }
      if (currentView === "home") loadFeed();
      if (currentView === "profile") loadMyPins();
      if (currentView === "saved") loadSaved();
    } catch (err) {
      alertBox($("#detail-error"), friendlyError(err));
    } finally {
      btn.disabled = false;
    }
  }

  /* ---------------- boards & saving ---------------- */
  async function myBoards() {
    var res = await client.from("boards").select("id,name,created_at")
      .eq("user_id", session.user.id).order("created_at", { ascending: true });
    if (res.error) throw res.error;
    return res.data || [];
  }

  async function openSaveSheet() {
    if (!currentPin) return;
    alertBox($("#save-error"), "");
    $("#sheet-save").hidden = false;
    var list = $("#save-boards");
    list.innerHTML = '<div class="board-empty">جاري التحميل…</div>';
    try {
      var boards = await myBoards();
      if (!boards.length) {
        list.innerHTML = '<div class="board-empty">مفيش لوحات لسه. اعمل لوحة جديدة تحت وهنحفظ فيها على طول.</div>';
        return;
      }
      var holding = await boardsHolding(currentPin.id, !!currentPin.imported);
      list.innerHTML = boards.map(function (b) {
        var has = !!holding[b.id];
        return '<button class="board-row" type="button" data-board="' + esc(b.id) + '" data-has="' + (has ? "1" : "0") + '">' +
          '<div class="board-thumb">' + boardIcon() + "</div>" +
          '<div class="board-meta"><b>' + esc(b.name) + "</b><span>" +
          (has ? "محفوظ هنا ✓" : "احفظ البين هنا") + "</span></div></button>";
      }).join("");
    } catch (err) {
      alertBox($("#save-error"), friendlyError(err));
    }
  }

  function boardIcon() {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      '<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><path d="M3.5 10h17"/></svg>';
  }

  function closeSaveSheet() { $("#sheet-save").hidden = true; }

  async function saveToBoard(boardId) {
    var row = { board_id: boardId, user_id: session.user.id };
    if (currentPin.imported) row.discovered_item_id = currentPin.id; else row.pin_id = currentPin.id;
    var res = await client.from("board_pins").insert(row);
    if (res.error) {
      if (res.error.code === "23505") return "exists";
      throw res.error;
    }
    return "saved";
  }

  async function boardsHolding(pinId, imported) {
    var res = await client.from("board_pins").select("board_id")
      .eq(imported ? "discovered_item_id" : "pin_id", pinId).eq("user_id", session.user.id);
    if (res.error) return {};
    var out = {};
    (res.data || []).forEach(function (r) { out[r.board_id] = true; });
    return out;
  }

  async function onPickBoard(ev) {
    var row = ev.target.closest("[data-board]");
    if (!row) return;
    if (row.dataset.has === "1") { toast("البين محفوظ في اللوحة دي بالفعل"); return; }
    try {
      var result = await saveToBoard(row.dataset.board);
      closeSaveSheet();
      toast(result === "exists" ? "البين محفوظ في اللوحة دي بالفعل" : "اتحفظ في اللوحة");
      if (currentView === "saved") loadSaved();
    } catch (err) {
      alertBox($("#save-error"), friendlyError(err));
    }
  }

  async function onCreateBoard() {
    var name = $("#in-new-board").value.trim();
    if (name.length < 2) { alertBox($("#save-error"), "اكتب اسم للوحة."); return; }
    var btn = $("#btn-create-board");
    btn.disabled = true;
    try {
      var res = await client.from("boards").insert({ user_id: session.user.id, name: name }).select("id").single();
      if (res.error) throw res.error;
      $("#in-new-board").value = "";
      await saveToBoard(res.data.id);
      closeSaveSheet();
      toast("اتعملت اللوحة واتحفظ فيها البين");
      if (currentView === "saved") loadSaved();
    } catch (err) {
      alertBox($("#save-error"), friendlyError(err));
    } finally {
      btn.disabled = false;
    }
  }

  async function loadSaved() {
    alertBox($("#saved-error"), "");
    var wrap = $("#saved-boards");
    try {
      var boards = await myBoards();
      var sv = await client.from("board_pins").select("board_id,pin_id,discovered_item_id,pins(id,image_path,title),discovered_items(id,source,external_id,image_url,title,credit,width,height)")
        .eq("user_id", session.user.id);
      if (sv.error) throw sv.error;
      var rows = sv.data || [];
      rows.forEach(function (r) { if (r.discovered_items) discItems[r.discovered_items.id] = r.discovered_items; });
      var hasItem = function (r) { return !!(r.pins || r.discovered_items); };
      var cardOf = function (r) { return r.pins ? pinCard(r.pins) : discCard(r.discovered_items); };

      if (!boards.length && !rows.length) {
        wrap.innerHTML = "";
        $("#saved-empty").hidden = false;
        return;
      }
      $("#saved-empty").hidden = true;

      var html = "";
      boards.forEach(function (b) {
        var mine = rows.filter(function (r) { return r.board_id === b.id && hasItem(r); });
        html += '<div class="board-section"><div class="board-section-head"><h3>' + esc(b.name) +
          "</h3><span>" + mine.length + " بين</span></div>";
        if (mine.length) {
          html += '<div class="masonry">' + mine.map(cardOf).join("") + "</div>";
        } else {
          html += '<div class="board-empty">اللوحة فاضية — افتح أي بين واحفظه هنا.</div>';
        }
        html += "</div>";
      });
      var orphan = rows.filter(function (r) { return !r.board_id && hasItem(r); });
      if (orphan.length) {
        html += '<div class="board-section"><div class="board-section-head"><h3>بدون لوحة</h3><span>' +
          orphan.length + " بين</span></div><div class=\"masonry\">" +
          orphan.map(cardOf).join("") + "</div></div>";
      }
      wrap.innerHTML = html;
      var idsAll = rows.filter(function (r) { return r.pins && r.pin_id; }).map(function (r) { return r.pin_id; });
      applyLikeBadges(await fetchMyLikes(idsAll));
    } catch (err) {
      wrap.innerHTML = "";
      alertBox($("#saved-error"), friendlyError(err));
    }
  }

  /* ---------------- search ---------------- */
  function searchIdle() {
    $("#search-idle").hidden = false;
    $("#search-results").hidden = true;
  }

  async function doSearch(raw) {
    var q = String(raw || "").trim().replace(/[,()%]/g, " ").replace(/\s+/g, " ");
    alertBox($("#search-error"), "");
    if (q.length < 2) { searchIdle(); return; }
    var like = "%" + q + "%";
    try {
      var accRes = await client.from("profiles").select("id,username,display_name")
        .or("username.ilike." + like + ",display_name.ilike." + like).limit(10);
      var pinRes = await client.from("pins").select("id,user_id,image_path,title,likes_count")
        .ilike("title", like).limit(30);
      if (accRes.error) throw accRes.error;
      if (pinRes.error) throw pinRes.error;

      var accounts = accRes.data || [];
      var pins = pinRes.data || [];
      var seen = {};
      pins.forEach(function (p) { seen[p.id] = true; });

      if (accounts.length) {
        var ids = accounts.map(function (a) { return a.id; });
        var byUser = await client.from("pins").select("id,user_id,image_path,title,likes_count").in("user_id", ids).limit(30);
        if (!byUser.error) {
          (byUser.data || []).forEach(function (p) { if (!seen[p.id]) { seen[p.id] = true; pins.push(p); } });
        }
      }

      $("#search-idle").hidden = true;
      $("#search-results").hidden = false;
      $("#search-accounts").innerHTML = accounts.map(function (a) {
        return '<div class="account-item"><div class="avatar sm"><span>' + esc(initials(a.display_name || a.username)) +
          "</span></div><div><b>" + esc(a.display_name || a.username) + '</b><span class="handle">@' + esc(a.username) + "</span></div></div>";
      }).join("");
      $("#search-pins").innerHTML = pins.map(pinCard).join("");
      $("#search-empty").hidden = !(accounts.length === 0 && pins.length === 0);
      applyLikeBadges(await fetchMyLikes(pins.map(function (p) { return p.id; })));
    } catch (err) {
      $("#search-idle").hidden = true;
      $("#search-results").hidden = false;
      $("#search-accounts").innerHTML = "";
      $("#search-pins").innerHTML = "";
      $("#search-empty").hidden = true;
      alertBox($("#search-error"), friendlyError(err));
    }
  }

  /* ---------------- profile tabs & views ---------------- */
  function setProfileTab(tab) {
    profileTab = tab;
    $$("#profile-tabs .seg-btn").forEach(function (b) { b.classList.toggle("is-on", b.dataset.ptab === tab); });
    var showPins = tab === "pins";
    if (showPins) {
      $("#my-saved-empty").hidden = true;
      loadMyPins();
    } else {
      $("#my-pins").hidden = true;
      $("#my-pins-empty").hidden = true;
      $("#my-saved-empty").hidden = false;
    }
  }

  function go(view) {
    currentView = view;
    $$(".view").forEach(function (v) { v.classList.toggle("is-on", v.dataset.view === view); });
    $$("#tabbar .tab").forEach(function (t) { t.classList.toggle("is-on", t.dataset.go === view); });
    var scroller = $("#views");
    if (scroller) scroller.scrollTop = 0;
    var topbar = $("#topbar");
    if (topbar) topbar.hidden = view === "profile";
    if (view === "home") loadFeed();
    if (view === "profile") setProfileTab(profileTab);
    if (view === "saved") loadSaved();
  }

  /* ---------------- create pin ---------------- */
  function imageDims(file) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var w = img.naturalWidth || 0, h = img.naturalHeight || 0;
        URL.revokeObjectURL(url);
        resolve({ w: w, h: h });
      };
      img.onerror = function () { URL.revokeObjectURL(url); resolve({ w: 0, h: 0 }); };
      img.src = url;
    });
  }

  function onPickPhoto(ev) {
    var f = ev.target.files && ev.target.files[0];
    if (!f) return;
    if (!/^image\//.test(f.type)) { alertBox($("#create-error"), "الملف ده مش صورة."); return; }
    chosenFile = f;
    alertBox($("#create-error"), "");
    var prev = $("#picker-preview");
    prev.src = URL.createObjectURL(f);
    prev.hidden = false;
    $("#picker-empty").hidden = true;
    $("#btn-change-photo").hidden = false;
  }

  function resetPinForm() {
    chosenFile = null;
    $("#in-photo").value = "";
    $("#in-title").value = "";
    $("#in-desc").value = "";
    $("#picker-preview").hidden = true;
    $("#picker-preview").removeAttribute("src");
    $("#picker-empty").hidden = false;
    $("#btn-change-photo").hidden = true;
    alertBox($("#create-error"), "");
  }

  async function onPublish(ev) {
    ev.preventDefault();
    if (busy) return;
    var btn = $("#btn-publish");
    alertBox($("#create-error"), "");
    if (!chosenFile) { alertBox($("#create-error"), "اختار صورة الأول."); return; }
    if (chosenFile.size > 8 * 1024 * 1024) { alertBox($("#create-error"), "الصورة كبيرة أوي. أقصى حجم ٨ ميجا."); return; }

    busy = true;
    setBusy(btn, true);
    try {
      var ext = (chosenFile.name.split(".").pop() || "jpg").toLowerCase();
      if (["jpg", "jpeg", "png", "webp"].indexOf(ext) < 0) ext = "jpg";
      var path = session.user.id + "/" + Date.now() + "." + ext;
      var up = await client.storage.from("pins").upload(path, chosenFile, {
        contentType: chosenFile.type || "image/jpeg", upsert: false
      });
      if (up.error) throw up.error;
      var dims = await imageDims(chosenFile);
      var ins = await client.from("pins").insert({
        user_id: session.user.id,
        title: $("#in-title").value.trim(),
        description: $("#in-desc").value.trim(),
        image_path: path,
        width: dims.w || null,
        height: dims.h || null
      }).select("id").single();
      if (ins.error) throw ins.error;
      resetPinForm();
      await loadProfile(session.user);
      renderProfile();
      await loadFeed();
      go("home");
      toast("اتنشر البين");
    } catch (err) {
      alertBox($("#create-error"), friendlyError(err));
    } finally {
      busy = false;
      setBusy(btn, false);
    }
  }

  /* ---------------- AI generate ---------------- */
  var AI_UPSCALE = { w: 2160, h: 3240 };
  var AI_STYLES = [
    {
      id: "anime_bw", label: "أنمي أبيض وأسود",
      suffix: "hand drawn 2D anime illustration, cel shading, not a photograph, black and white, moody atmosphere, high contrast monochrome, film grain, soft rim light, vertical composition, no text, no watermark",
      subjects: [
        "a lone adult figure standing in heavy rain on an empty street, seen from behind",
        "an empty graveyard at night, tilted headstones, mist on the ground",
        "a moonlit empty field with tall grass bending in the wind",
        "a wet street with one street lamp glowing, rain streaks in the air",
        "a dark empty classroom with moonlight through the window",
        "an adult figure with an umbrella walking away under a bridge at night"
      ],
      titles: ["ماشي في المطرة", "قبر في الضلمة", "حقل والقمر", "لمبة وشارع فاضي", "فصل بالليل", "تحت الكوبري"]
    },
    {
      id: "mask", label: "قناع مرعب",
      suffix: "monochrome anime portrait, high contrast, dramatic cloudy sky, film grain, one glowing accent color in the eye, no text, no watermark",
      subjects: [
        "an adult figure wearing a cracked skull mask with long rabbit ears, one glowing violet eye",
        "an adult figure in a black hooded jacket wearing a stitched mask, one glowing red eye",
        "an adult figure with a bone white mask and a single glowing eye looking straight ahead",
        "a monstrous mask with sharp teeth, one eye glowing, dark background",
        "an adult figure wearing a mask that is half skull half plain, violet glow inside the eye socket",
        "an adult figure in a rain jacket with the mask tilted, neon glow behind"
      ],
      titles: ["قناع بعين بتنور", "وش العظمة", "نص وش", "سنة في الضلمة", "قناع الأرنب", "عين واحدة بتشوفك"]
    },
    {
      id: "gothic", label: "رعب قوطي",
      suffix: "gothic horror illustration, black and white with a single deep red accent, high contrast, painterly, vertical composition, no text, no watermark",
      subjects: [
        "a hooded skeleton reaper holding a scythe, standing in fog",
        "a crowned reaper with a long cloak under a huge red moon",
        "a dark cathedral doorway with a red glow inside",
        "an old graveyard gate with iron spikes, red moon behind",
        "a hooded figure holding a lantern on a stone bridge at night",
        "a ruined chapel with one red stained glass window"
      ],
      titles: ["الحصاد في الضباب", "قمر أحمر", "باب الكنيسة", "بوابة المقابر", "فانوس على الكوبري", "شباك أحمر"]
    },
    {
      id: "night_photo", label: "تصوير ليلي",
      suffix: "cinematic night photography, near monochrome, heavy grain, deep blacks, subtle glow, vertical composition, no text, no watermark",
      subjects: [
        "a star field and the milky way over a bare tree silhouette",
        "the moon behind thin clouds over a dark field",
        "a lone bare tree on a hill under a starry sky",
        "long exposure stars over a still lake with a dark shoreline",
        "fog rolling over a dark road with one distant light",
        "a crescent moon above a black mountain ridge"
      ],
      titles: ["سما فيها نجوم", "القمر ورا السحاب", "شجرة لوحدها", "نجوم على البحيرة", "طريق في الضباب", "هلال فوق الجبل"]
    },
    {
      id: "japan_rain", label: "شارع ياباني في المطر",
      suffix: "anime style Japanese city at night in rain, monochrome with one warm amber accent, wet asphalt reflections, cinematic wide shot, film grain, no text, no watermark",
      subjects: [
        "a busy Tokyo intersection at night in the rain, signs glowing amber",
        "a narrow Japanese alley with lanterns and rain on the pavement",
        "a train crossing in the rain at night with one signal light glowing",
        "a convenience store on a wet street at night, windows glowing",
        "a rooftop view over a rainy Japanese city, signs and wires",
        "a quiet Japanese street with a vending machine glowing in the rain"
      ],
      titles: ["تقاطع في المطر", "حارة فوانيس", "مزلقان بالليل", "حاجة بتنور في الشارع", "سطح بيطل على المدينة", "ماكينة في المطر"]
    },
    {
      id: "minimal_wall", label: "خلفية مينيمال",
      suffix: "monochrome black and white night sky, deep black background, grainy film, no color, no horizon clutter, minimal wallpaper, lots of empty space, no text, no watermark",
      subjects: [
        "a plain full moon in a black sky with tiny stars",
        "a thin crescent moon with a soft glow, mostly black",
        "a dark sky with faint stars and one small cloud",
        "a single bare branch silhouette in the corner of a black frame",
        "a dark gradient sky above a faint horizon line",
        "a small glowing orb floating in a black void"
      ],
      titles: ["قمر في نص الصورة", "هلال", "سما فيها نجوم قليلة", "فرع في الركن", "خط الأفق", "نور صغير"]
    },
    {
      id: "sketch", label: "رسم بالقلم",
      suffix: "pencil and charcoal sketch, rough graphite texture, high contrast black and white, paper grain, sketchbook style, no text, no watermark",
      subjects: [
        "a human skull drawn in charcoal with deep shadows",
        "a stitched teddy bear sketch with worn fabric on a dark background",
        "an old wooden house sketch with crooked windows",
        "a crow perched on a bare branch, charcoal drawing",
        "a hand holding a small bird, graphite sketch",
        "a moth with detailed wings, ink and pencil"
      ],
      titles: ["جمجمة بالقلم", "دبدوب مخيط", "بيت خشب قديم", "غراب على فرع", "إيد وعصفورة", "فراشة بالقلم"]
    },
    {
      id: "line_mark", label: "مارك بخط رفيع",
      suffix: "",
      subjects: [],
      titles: ["قمر في دايرة", "عين بخط", "جبل وقمر", "حية دايرة", "وردة بخط", "جمجمة بخط", "نجمة وقمر", "موج وقمر"]
    }
  ];

  /* ---------------- ماركات بخط رفيع (مرسومة بالكود) ---------------- */
  var MARK_TITLES = ["قمر في دايرة", "عين بخط", "جبل وقمر", "حية دايرة", "وردة بخط", "جمجمة بخط", "نجمة وقمر", "موج وقمر"];

  function drawMark(idx, w, h) {
    var c = document.createElement("canvas");
    c.width = w; c.height = h;
    var g = c.getContext("2d");
    g.fillStyle = "#000000";
    g.fillRect(0, 0, w, h);
    var s = Math.min(w, h) * 0.66;
    var cx = w / 2, cy = h / 2;
    var lw = Math.max(2, Math.round(Math.min(w, h) * 0.0055));
    g.strokeStyle = "#ffffff";
    g.lineWidth = lw;
    g.lineCap = "round";
    g.lineJoin = "round";
    var P = function (x, y) { return [cx + x * s / 2, cy + y * s / 2]; };
    var line = function (x1, y1, x2, y2) { var a = P(x1, y1), b = P(x2, y2); g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); };
    var circle = function (x, y, r) { var p = P(x, y); g.beginPath(); g.arc(p[0], p[1], r * s / 2, 0, Math.PI * 2); g.stroke(); };
    var arc = function (x, y, r, a1, a2) { var p = P(x, y); g.beginPath(); g.arc(p[0], p[1], r * s / 2, a1, a2); g.stroke(); };
    var poly = function (pts) {
      g.beginPath();
      pts.forEach(function (pt, i) { var p = P(pt[0], pt[1]); if (i === 0) g.moveTo(p[0], p[1]); else g.lineTo(p[0], p[1]); });
      g.stroke();
    };

    if (idx === 0) {
      circle(0, 0, 0.86);
      arc(0.10, 0, 0.46, Math.PI * 0.22, Math.PI * 1.78);
    } else if (idx === 1) {
      var a1 = P(-0.62, 0), a2 = P(0.62, 0), top = P(0, -0.34), bot = P(0, 0.34);
      g.beginPath(); g.moveTo(a1[0], a1[1]); g.quadraticCurveTo(top[0], top[1], a2[0], a2[1]); g.stroke();
      g.beginPath(); g.moveTo(a1[0], a1[1]); g.quadraticCurveTo(bot[0], bot[1], a2[0], a2[1]); g.stroke();
      circle(0, 0, 0.22);
      line(0, -0.62, 0, 0.62);
    } else if (idx === 2) {
      poly([[-0.78, 0.42], [-0.30, -0.06], [-0.06, 0.16], [0.20, -0.26], [0.78, 0.42]]);
      circle(0.34, -0.50, 0.18);
    } else if (idx === 3) {
      circle(0, 0, 0.84);
      var pts = [];
      for (var t = 0; t <= 1.0001; t += 0.02) {
        pts.push([Math.sin(t * Math.PI * 3.2) * 0.34, -0.52 + t * 1.04]);
      }
      poly(pts);
      circle(Math.sin(3.2 * Math.PI) * 0.34 * 0 + 0, 0, 0.001);
    } else if (idx === 4) {
      var r0 = P(-0.58, -0.58), r1 = P(0.58, -0.58), r2 = P(0.58, 0.58), r3 = P(-0.58, 0.58);
      g.beginPath();
      g.moveTo(r0[0], r0[1] + 0);
      g.lineTo(r1[0], r1[1]);
      g.lineTo(r2[0], r2[1]);
      g.lineTo(r3[0], r3[1]);
      g.closePath();
      g.stroke();
      arc(0.06, 0, 0.30, Math.PI * 0.25, Math.PI * 1.75);
    } else if (idx === 5) {
      arc(0, -0.06, 0.56, Math.PI, Math.PI * 2);
      line(-0.56, -0.06, -0.56, 0.28);
      line(0.56, -0.06, 0.56, 0.28);
      line(-0.56, 0.28, 0.56, 0.28);
      circle(-0.26, -0.06, 0.15);
      circle(0.26, -0.06, 0.15);
      line(-0.10, 0.28, -0.10, 0.46);
      line(0.10, 0.28, 0.10, 0.46);
    } else if (idx === 6) {
      var star = [];
      for (var k = 0; k < 10; k++) {
        var rad = (k % 2 === 0) ? 0.56 : 0.24;
        var th2 = -Math.PI / 2 + k * Math.PI / 5;
        star.push([Math.cos(th2) * rad - 0.14, Math.sin(th2) * rad - 0.06]);
      }
      star.push(star[0]);
      poly(star);
      arc(0.42, 0.30, 0.24, Math.PI * 0.15, Math.PI * 1.6);
    } else {
      [0.10, 0.34, 0.58].forEach(function (yy) {
        var wv = [];
        for (var x = -0.8; x <= 0.8001; x += 0.05) wv.push([x, yy + Math.sin(x * 6.5) * 0.05]);
        poly(wv);
      });
      circle(0.0, -0.52, 0.24);
    }

    // حبيبات خفيفة
    var dots = Math.round(w * h / 700);
    for (var d = 0; d < dots; d++) {
      var px = Math.random() * w, py = Math.random() * h;
      g.fillStyle = "rgba(255,255,255," + (Math.random() * 0.06).toFixed(3) + ")";
      g.fillRect(px, py, 1, 1);
    }
    return c;
  }

  var aiStyle = 0;
  var aiSize = "phone";
  var aiBlob = null;
  var aiDims = null;
  var aiBusy = false;

  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

  function aiChips() {
    var box = $("#ai-themes");
    box.innerHTML = "";
    AI_STYLES.forEach(function (t, i) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "ai-chip" + (i === aiStyle ? " is-on" : "");
      b.textContent = t.label;
      b.setAttribute("data-theme", t.id);
      b.addEventListener("click", function () { aiStyle = i; aiChips(); });
      box.appendChild(b);
    });
  }

  function setAiSize(s) {
    aiSize = s;
    $$("#ai-size .seg-btn").forEach(function (b) { b.classList.toggle("is-on", b.dataset.asize === s); });
  }

  function setCreateMode(m) {
    $$("#create-seg .seg-btn").forEach(function (b) { b.classList.toggle("is-on", b.dataset.cmode === m); });
    $("#form-pin").hidden = m !== "upload";
    $("#form-ai").hidden = m !== "ai";
    alertBox($("#create-error"), "");
    alertBox($("#ai-error"), "");
  }

  function resetAiForm() {
    aiBlob = null;
    aiDims = null;
    $("#in-ai-title").value = "";
    var img = $("#ai-img");
    if (img.src) URL.revokeObjectURL(img.src);
    img.removeAttribute("src");
    img.hidden = true;
    $("#ai-empty").hidden = false;
    $("#ai-empty").textContent = "اختار استايل واضغط «ولّد صورة». الموديل المجاني بيرجع صورة كل ٤٥ ثانية، فممكن تاخد نص دقيقة.";
    $("#ai-note").hidden = true;
    $("#ai-note").textContent = "";
    alertBox($("#ai-error"), "");
  }

  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error("الصورة مش راضية تتحمل.")); };
      img.src = src;
    });
  }

  function cleanCanvas(img) {
    var cw = img.naturalWidth || img.width, ch = img.naturalHeight || img.height;
    var keep = Math.round(ch * 0.94);
    var c = document.createElement("canvas");
    c.width = cw;
    c.height = keep;
    var cx = c.getContext("2d");
    cx.imageSmoothingEnabled = true;
    cx.imageSmoothingQuality = "high";
    cx.drawImage(img, 0, 0, cw, keep, 0, 0, cw, keep);
    return c;
  }

  function canvasToBlob(canvas, q) {
    return new Promise(function (resolve) { canvas.toBlob(function (b) { resolve(b); }, "image/jpeg", q); });
  }

  async function upscaleTo4k(src) {
    var native = { w: src.width, h: src.height };
    var cur = src, curW = native.w, curH = native.h;
    while (curW < AI_UPSCALE.w) {
      var nw = Math.min(AI_UPSCALE.w, curW * 2);
      var nh = Math.round(curH * (nw / curW));
      var step = document.createElement("canvas");
      step.width = nw; step.height = nh;
      var sc = step.getContext("2d");
      sc.imageSmoothingEnabled = true;
      sc.imageSmoothingQuality = "high";
      sc.drawImage(cur, 0, 0, nw, nh);
      cur = step; curW = nw; curH = nh;
    }
    var tRatio = AI_UPSCALE.w / AI_UPSCALE.h, sRatio = curW / curH;
    var sx = 0, sy = 0, sw = curW, sh = curH;
    if (sRatio > tRatio) { sw = Math.round(curH * tRatio); sx = Math.round((curW - sw) / 2); }
    else { sh = Math.round(curW / tRatio); sy = Math.round((curH - sh) / 2); }
    var fin = document.createElement("canvas");
    fin.width = AI_UPSCALE.w; fin.height = AI_UPSCALE.h;
    var fx = fin.getContext("2d");
    fx.imageSmoothingEnabled = true;
    fx.imageSmoothingQuality = "high";
    try { fx.filter = "contrast(1.05) saturate(1.04)"; } catch (e) {}
    fx.drawImage(cur, sx, sy, sw, sh, 0, 0, AI_UPSCALE.w, AI_UPSCALE.h);
    var out = await new Promise(function (resolve) { fin.toBlob(function (b) { resolve(b); }, "image/jpeg", 0.9); });
    if (!out) throw new Error("مش قادر أجهز الصورة للنشر.");
    return { blob: out, native: native, dims: { w: AI_UPSCALE.w, h: AI_UPSCALE.h } };
  }

  async function aiGenerate() {
    if (aiBusy) return;
    var btn = $("#btn-ai-generate");
    alertBox($("#ai-error"), "");
    aiBusy = true;
    setBusy(btn, true);
    $("#ai-empty").textContent = "بنجهز الصورة… ممكن تاخد لحد نص دقيقة.";
    $("#ai-empty").hidden = false;
    try {
      var st = AI_STYLES[aiStyle];
      if (st.id === "line_mark") {
        var mi = Math.floor(Math.random() * MARK_TITLES.length);
        var mdims = aiSize === "4k" ? { w: AI_UPSCALE.w, h: AI_UPSCALE.h } : { w: 640, h: 960 };
        var mcanvas = drawMark(mi, mdims.w, mdims.h);
        var mblob = await canvasToBlob(mcanvas, 0.92);
        if (!mblob) throw new Error("مش قادر أجهز الصورة للنشر.");
        aiBlob = mblob;
        aiDims = { w: mdims.w, h: mdims.h };
        var mimg = $("#ai-img");
        mimg.src = URL.createObjectURL(aiBlob);
        mimg.hidden = false;
        $("#ai-empty").hidden = true;
        $("#ai-note").textContent = "مارك مرسوم بالكود (خط أبيض رفيع على أسود) · " + mdims.w + "×" + mdims.h + " · " + Math.round(mblob.size / 1024) + " كيلوبايت";
        $("#ai-note").hidden = false;
        if (!$("#in-ai-title").value.trim()) $("#in-ai-title").value = MARK_TITLES[mi];
        return;
      }
      var si = Math.floor(Math.random() * st.subjects.length);
      var prompt = st.subjects[si] + ", " + st.suffix;
      var titleForSubject = st.titles[si % st.titles.length];
      var seed = Math.floor(Math.random() * 1000000);
      var url = "https://image.pollinations.ai/prompt/" + encodeURIComponent(prompt) +
        "?width=768&height=1152&nologo=true&seed=" + seed;
      var ctrl = new AbortController();
      var timer = setTimeout(function () { ctrl.abort(); }, 110000);
      var res = await fetch(url, { signal: ctrl.signal, cache: "no-store" });
      clearTimeout(timer);
      if (!res.ok) {
        var body = null;
        try { body = await res.json(); } catch (e) {}
        var code = body && body.error && body.error.code;
        if (res.status === 402 || code === "FREE_LIMIT") throw new Error("الخدمة المجانية بتسمح بصورة كل ٤٥ ثانية. استنى نص دقيقة وجرب تاني.");
        if (res.status === 503) throw new Error("سيرفر التوليد مشغول دلوقتي. جرب تاني بعد شوية.");
        throw new Error("التوليد فشل (" + res.status + "). جرب تاني.");
      }
      var got = await res.blob();
      if (!got || !got.size) throw new Error("رجعت صورة فاضية. جرب تاني.");
      var url2 = URL.createObjectURL(got);
      var img = await loadImage(url2);
      var clean = cleanCanvas(img);
      var native = { w: img.naturalWidth, h: img.naturalHeight };
      URL.revokeObjectURL(url2);
      var out;
      if (aiSize === "4k") {
        out = await upscaleTo4k(clean);
      } else {
        var small = await canvasToBlob(clean, 0.88);
        if (!small) throw new Error("مش قادر أجهز الصورة للنشر.");
        out = { blob: small, native: native, dims: { w: clean.width, h: clean.height } };
      }
      aiBlob = out.blob;
      aiDims = out.dims;
      var img = $("#ai-img");
      img.src = URL.createObjectURL(aiBlob);
      img.hidden = false;
      $("#ai-empty").hidden = true;
      $("#ai-note").textContent = "مقاس الصورة " + aiDims.w + "×" + aiDims.h + " · " + Math.round(aiBlob.size / 1024) + " كيلوبايت" +
        (aiSize === "4k" ? " (مكبّرة من " + out.native.w + "×" + out.native.h + "، فالتفاصيل مش أصلية 4K)" : " — حجم مناسب للموبايل والتخزين");
      $("#ai-note").hidden = false;
      if (!$("#in-ai-title").value.trim()) $("#in-ai-title").value = titleForSubject;
    } catch (err) {
      var msg;
      if (err && err.name === "AbortError") msg = "التوليد خد وقت أطول من المسموح. جرب تاني.";
      else if (err instanceof TypeError || /Failed to fetch|NetworkError|Load failed/i.test(String((err && err.message) || "")))
        msg = "مش قادر أوصل لخدمة التوليد. اتأكد من الاتصال وجرب تاني.";
      else msg = (err && err.message) || "حصلت مشكلة في التوليد.";
      alertBox($("#ai-error"), msg);
      $("#ai-empty").textContent = "مفيش صورة لسه. جرب تضغط «ولّد صورة» تاني.";
    } finally {
      aiBusy = false;
      setBusy(btn, false);
    }
  }

  async function onAiPublish(ev) {
    ev.preventDefault();
    if (busy) return;
    var btn = $("#btn-ai-publish");
    alertBox($("#ai-error"), "");
    if (!aiBlob) { alertBox($("#ai-error"), "ولّد صورة الأول."); return; }
    busy = true;
    setBusy(btn, true);
    try {
      var title = $("#in-ai-title").value.trim() || pick(AI_STYLES[aiStyle].titles);
      var path = session.user.id + "/" + Date.now() + ".jpg";
      var up = await client.storage.from("pins").upload(path, aiBlob, { contentType: "image/jpeg", upsert: false });
      if (up.error) throw up.error;
      var ins = await client.from("pins").insert({
        user_id: session.user.id,
        title: title,
        description: "",
        image_path: path,
        width: aiDims ? aiDims.w : null,
        height: aiDims ? aiDims.h : null
      }).select("id").single();
      if (ins.error) throw ins.error;
      resetAiForm();
      await loadProfile(session.user);
      renderProfile();
      await loadFeed();
      go("home");
      toast("اتنشر البين");
    } catch (err) {
      alertBox($("#ai-error"), friendlyError(err));
    } finally {
      busy = false;
      setBusy(btn, false);
    }
  }

  /* ---------------- edit profile ---------------- */
  function openSheet() {
    $("#ed-name").value = (profile && profile.display_name) || "";
    $("#ed-username").value = (profile && profile.username) || "";
    $("#ed-bio").value = (profile && profile.bio) || "";
    alertBox($("#edit-error"), "");
    $("#sheet-edit").hidden = false;
  }
  function closeSheet() { $("#sheet-edit").hidden = true; }

  async function onSaveProfile(ev) {
    ev.preventDefault();
    var btn = $("#btn-save-profile");
    var name = $("#ed-name").value.trim();
    var uname = $("#ed-username").value.trim().toLowerCase();
    var bio = $("#ed-bio").value.trim();
    alertBox($("#edit-error"), "");
    if (name.length < 2) { alertBox($("#edit-error"), "اكتب اسمك."); return; }
    if (!validUsername(uname)) { alertBox($("#edit-error"), "اسم المستخدم لازم حروف إنجليزي صغيرة أو أرقام أو _، من ٣ لـ ٢٠ حرف."); return; }
    setBusy(btn, true);
    try {
      var res = await client.from("profiles")
        .update({ display_name: name, username: uname, bio: bio })
        .eq("id", session.user.id).select("*").single();
      if (res.error) throw res.error;
      profile = res.data;
      renderProfile();
      closeSheet();
      toast("اتحفظ التعديل");
    } catch (err) {
      alertBox($("#edit-error"), friendlyError(err));
    } finally {
      setBusy(btn, false);
    }
  }

  /* ---------------- boot ---------------- */
  async function boot() {
    if (!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY) {
      $("#setup-detail").textContent = "SUPABASE_URL = (فاضي)\nSUPABASE_ANON_KEY = (فاضي)";
      show("screen-setup");
      hideSplash();
      return;
    }
    client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: "dabbous.auth" }
    });
    try {
      var got = await client.auth.getSession();
      var s = got.data && got.data.session;
      if (s) { await afterAuth(s); }
      else { show("screen-auth"); hideSplash(); }
    } catch (e) {
      show("screen-auth");
      alertBox($("#auth-error"), friendlyError(e));
      hideSplash();
    }
    client.auth.onAuthStateChange(function (event) {
      if (event === "SIGNED_OUT") {
        session = null; profile = null;
        show("screen-auth");
        setMode("signin");
      }
    });
  }

  /* ---------------- wiring ---------------- */
  document.addEventListener("DOMContentLoaded", function () {
    $$("#auth-seg .seg-btn").forEach(function (b) {
      b.addEventListener("click", function () { setMode(b.dataset.mode); });
    });
    $("#form-auth").addEventListener("submit", onSubmitAuth);
    $("#form-edit").addEventListener("submit", onSaveProfile);
    $("#form-pin").addEventListener("submit", onPublish);
    $("#in-photo").addEventListener("change", onPickPhoto);

    $("#btn-eye").addEventListener("click", function () {
      var inp = $("#in-password");
      var on = inp.type === "password";
      inp.type = on ? "text" : "password";
      $("#btn-eye").classList.toggle("is-on", on);
    });

    $$("#tabbar .tab").forEach(function (t) {
      t.addEventListener("click", function () { go(t.dataset.go); });
    });
    $("#btn-top-search").addEventListener("click", function () { go("search"); $("#in-search").focus(); });
    $("#btn-top-avatar").addEventListener("click", function () { go("profile"); });
    $("#btn-first-pin").addEventListener("click", function () { go("create"); });

    // pin taps anywhere
    ["#feed", "#my-pins", "#search-pins", "#saved-boards"].forEach(function (sel) {
      var el = $(sel);
      if (!el) return;
      el.addEventListener("click", function (ev) {
        var card = ev.target.closest("[data-pin]");
        if (card) { openPin(card.dataset.pin); return; }
        var item = ev.target.closest("[data-item]");
        if (item) openItem(item.dataset.item);
      });
    });

    $$("#feed-tabs .seg-btn").forEach(function (b) {
      b.addEventListener("click", function () { setFeedTab(b.dataset.ftab); });
    });
    $("#discover").addEventListener("click", function (ev) {
      var card = ev.target.closest("[data-item]");
      if (card) openItem(card.dataset.item);
    });
    $("#discover").addEventListener("error", function (ev) {
      var card = ev.target && ev.target.closest && ev.target.closest(".pin");
      if (card) card.remove();
    }, true);
    $("#btn-more-disc").addEventListener("click", function () { loadDiscover(false); });
    $("#btn-detail-close").addEventListener("click", closePin);
    $("#btn-detail-del").addEventListener("click", openDeleteSheet);
    $("#detail-img").addEventListener("click", openActionSheet);
    $("#btn-act-download").addEventListener("click", actDownload);
    $("#btn-act-share").addEventListener("click", actShare);
    $("#btn-act-save").addEventListener("click", actSave);
    $("#sheet-actions").addEventListener("click", function (ev) {
      if (ev.target.dataset.close) closeActionSheet();
    });
    $("#btn-del-cancel").addEventListener("click", closeDeleteSheet);
    $("#btn-del-confirm").addEventListener("click", doDeletePin);
    $("#sheet-del").addEventListener("click", function (ev) {
      if (ev.target.dataset.close) closeDeleteSheet();
    });
    $("#btn-detail-like").addEventListener("click", toggleLike);
    $("#btn-detail-save").addEventListener("click", openSaveSheet);
    $("#sheet-save").addEventListener("click", function (ev) {
      if (ev.target.dataset.close) closeSaveSheet();
    });
    $("#save-boards").addEventListener("click", onPickBoard);
    $("#btn-create-board").addEventListener("click", onCreateBoard);

    $("#in-search").addEventListener("input", function (ev) {
      var v = ev.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () { doSearch(v); }, 350);
    });

    $$("#profile-tabs .seg-btn").forEach(function (b) {
      b.addEventListener("click", function () { setProfileTab(b.dataset.ptab); });
    });

    $$("#create-seg .seg-btn").forEach(function (b) {
      b.addEventListener("click", function () { setCreateMode(b.dataset.cmode); });
    });
    $$("#ai-size .seg-btn").forEach(function (b) {
      b.addEventListener("click", function () { setAiSize(b.dataset.asize); });
    });
    $("#btn-ai-generate").addEventListener("click", aiGenerate);
    $("#form-ai").addEventListener("submit", onAiPublish);
    aiChips();

    $("#btn-more-pins").addEventListener("click", function () { loadMyPins(false); });
    $("#btn-edit").addEventListener("click", openSheet);
    $("#btn-share").addEventListener("click", function () {
      var handle = "@" + ((profile && profile.username) || "");
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(handle).then(function () { toast("اتنسخ اسم المستخدم: " + handle); },
          function () { toast("اسم المستخدم بتاعك: " + handle); });
      } else {
        toast("اسم المستخدم بتاعك: " + handle);
      }
    });
    $("#sheet-edit").addEventListener("click", function (ev) {
      if (ev.target.dataset.close) closeSheet();
    });

    $("#btn-signout").addEventListener("click", async function () {
      try { await client.auth.signOut(); } catch (e) {}
      session = null; profile = null;
      resetPinForm();
      $("#feed").innerHTML = "";
      $("#my-pins").innerHTML = "";
      $("#saved-boards").innerHTML = "";
      $("#search-results").hidden = true;
      $("#search-idle").hidden = false;
      $("#in-search").value = "";
      closePin();
      show("screen-auth");
      setMode("signin");
      $("#in-password").value = "";
    });

    boot();
  });

  window.__handleDeepLink = function (url) {
    try {
      var frag = String(url).split("#")[1] || "";
      var q = {};
      frag.split("&").forEach(function (kv) {
        var i = kv.indexOf("=");
        if (i > 0) q[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1));
      });
      if (!client || !q.access_token || !q.refresh_token) return;
      client.auth.setSession({ access_token: q.access_token, refresh_token: q.refresh_token })
        .then(function (r) { if (r && r.data && r.data.session) afterAuth(r.data.session); });
    } catch (e) {}
  };

  window.__onAndroidBack = function () {
    if (!$("#pin-detail").hidden) { closePin(); return "handled"; }
    if (!$("#sheet-actions").hidden) { closeActionSheet(); return "handled"; }
    if (!$("#sheet-del").hidden) { closeDeleteSheet(); return "handled"; }
    if (!$("#sheet-save").hidden) { closeSaveSheet(); return "handled"; }
    if (!$("#sheet-edit").hidden) { closeSheet(); return "handled"; }
    if (!$("#screen-app").hidden && currentView !== "home") { go("home"); return "handled"; }
    return "exit";
  };
})();
