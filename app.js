function tampilkanError(pesan) {
  $("gate").hidden = false;
  $("app").hidden = true;
  $("gate").innerHTML = `
    <div style="text-align:center;max-width:520px;padding:20px">
      <p style="color:#dc2626;font-weight:600;word-break:break-word">${esc(pesan)}</p>
      <button onclick="sb.auth.signOut().then(()=>location.replace('login.html'))">Kembali ke login</button>
    </div>`;
}

async function init() {
  const { data: { session }, error: sErr } = await sb.auth.getSession();
  if (sErr || !session) return location.replace("login.html");

  const { data: prof, error: pErr } = await sb.from("profiles").select("*").eq("id", session.user.id).maybeSingle();
  if (pErr) return tampilkanError("Gagal membaca profil: " + pErr.message);
  if (!prof) return tampilkanError("Akun " + session.user.email + " belum ada di tabel profiles. UID: " + session.user.id);
  if (!prof.aktif) return tampilkanError("Akun ini dinonaktifkan.");
  me = prof;

  $("u-nama").textContent = me.nama;
  $("u-role").textContent = me.role === "admin" ? "Admin" : "Crew";
  document.querySelectorAll("[data-admin]").forEach(el => { el.hidden = me.role !== "admin"; });

  $("gate").hidden = true;
  $("app").hidden = false;

  $("tgl").value = tgl;
  $("tgl2").value = tgl;
  $("sh-tgl").value = tgl;
  updateShiftForm();
  cekDok();

  await Promise.all([loadReports(), loadShifts()]);
  subscribeRealtime();
  showView(location.hash.slice(1) || "input");
}
