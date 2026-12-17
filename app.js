const sb = supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);

const SECTIONS = [
  { no: 1, title: "Check Pelayanan via CCTV", groups: [["Customer Service", 1], ["Ruang Operator", 1], ["Ruang Foto", 1]] },
  { no: 2, title: "Rating Google Maps", groups: [["Rating Google Maps", 1]] },
  { no: 3, title: "Bukti Telah Mengisi Daily Report", groups: [["Bukti Daily Report", 1]] },
  { no: 4, title: "Cek Operasional CCTV", groups: [["Operasional CCTV", 1]] },
  { no: 5, title: "Checking Foto", groups: [["Studio 1", 3], ["Studio 2", 3], ["Photobox", 3]] },
  { no: 6, title: "Cash Opname", groups: [["Cash Opname", 2]] },
  { no: 7, title: "Kebersihan", groups: [["Kebersihan", 4]] },
  { no: 8, title: "Cek Aset", groups: [["Cek Aset", 4]] },
  { no: 9, title: "Cek Kondisi Background", groups: [["Kondisi Background", 2]] },
  { no: 10, title: "Defect / Kerusakan Outlet", groups: [["Defect / Kerusakan", 4]] }
];

const VIEWS = ["input", "laporan", "shift", "jadwal", "rekapshift", "dokumentasi", "riwayat", "akun"];
const ADMIN_VIEWS = ["rekapshift", "riwayat", "akun"];

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const todayISO = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const fmtTgl = iso => new Date(iso + "T00:00:00").toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const tglNow = () => new Date().toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta" });
const waktuLokal = iso => new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" });
const labelsOf = s => s.groups.flatMap(([l, n]) => Array.from({ length: n }, (_, i) => n > 1 ? `${l} ${i + 1}` : l));
const secOf = no => SECTIONS.find(s => s.no === no);
const safeName = n => n.replace(/[^a-zA-Z0-9._-]/g, "_");
const linkLaporan = t => new URL("laporan.html?tanggal=" + t, location.href).href;

let me = null;
let tgl = todayISO();
let reports = {};
let shifts = [];
let shiftTerakhir = null;
const pending = {};
const msgs = {};

async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch (e) { return false; }
}

async function log(aksi, detail) {
  await sb.from("activity_log").insert({ user_id: me.id, nama: me.nama, aksi, detail });
}

// ===== autentikasi =====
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

function subscribeRealtime() {
  sb.channel("realtime")
    .on("postgres_changes", { event: "*", schema: "public", table: "reports" }, loadReports)
    .on("postgres_changes", { event: "*", schema: "public", table: "shifts" }, loadShifts)
    .on("postgres_changes", { event: "*", schema: "public", table: "laporan_harian" }, cekHarian)
    .subscribe();
}

// ===== tampilan tab =====
function showView(v) {
  if (!VIEWS.includes(v) || (ADMIN_VIEWS.includes(v) && me.role !== "admin")) v = "input";
  VIEWS.forEach(x => { const s = $("v-" + x); if (s) s.hidden = x !== v; });
  document.querySelectorAll("nav.tabs button").forEach(b => b.classList.toggle("active", b.dataset.v === v));
  if (v === "riwayat") loadLog();
  if (v === "akun") loadAkun();
  renderAll();
}

function renderAll() {
  renderInput();
  renderLaporan();
  renderShift();
}

function setMsg(no, t) {
  msgs[no] = t;
  renderInput();
}

function setTanggal(v) {
  tgl = v || todayISO();
  $("tgl").value = tgl;
  $("tgl2").value = tgl;
  Object.keys(pending).forEach(k => delete pending[k]);
  loadReports();
}

// ===== daily checking =====
async function loadReports() {
  const { data, error } = await sb.from("reports").select("*").eq("tanggal", tgl);
  if (error) { $("status").textContent = "Gagal memuat laporan: " + error.message; return; }
  reports = {};
  (data || []).forEach(r => reports[r.no] = r);
  renderAll();
  await cekHarian();
}

function renderInput() {
  $("sections").innerHTML = SECTIONS.map(s => {
    const labs = labelsOf(s);
    const sv = (reports[s.no] && reports[s.no].slots) || [];
    const pd = pending[s.no] || {};
    const terisi = labs.filter((_, i) => pd[i] || (sv[i] && sv[i].url)).length;
    const cells = labs.map((lab, i) => {
      const src = pd[i] ? pd[i].url : (sv[i] && sv[i].url) || "";
      return `<div class="cell">
        <div class="glabel">${esc(lab)}</div>
        <div class="ph">${src ? `<img src="${esc(src)}" alt="">` : "Belum ada foto"}</div>
        <input type="file" accept="image/*" class="pick" data-no="${s.no}" data-i="${i}">
      </div>`;
    }).join("");
    const after = reports[s.no]
      ? `<a class="btn" href="laporan.html?tanggal=${esc(tgl)}" target="_blank">Lihat laporan</a>
         <button class="wa" data-wa="${s.no}">Salin pesan & buka WA Grup</button>` : "";
    return `<div class="card">
      <div class="sechead">
        <h2>${s.no}. ${esc(s.title)}</h2>
        <span class="badge ${terisi === labs.length ? "ok" : ""}">${terisi}/${labs.length}</span>
      </div>
      <div class="cells">${cells}</div>
      <div class="btnrow">
        <button class="secondary" data-fill="${s.no}">Isi kekurangan dari laporan sebelumnya</button>
        <button class="wa" data-send="${s.no}" ${terisi ? "" : "disabled"}>Kirim ${esc(s.title)}</button>
      </div>
      <p class="note">${esc(msgs[s.no] || "")}</p>
      ${after ? `<div class="btnrow">${after}</div>` : ""}
    </div>`;
  }).join("");
}

function renderLaporan() {
  const rows = SECTIONS.map(s => ({ s, v: reports[s.no] }));
  const sudah = rows.filter(x => x.v).length;
  const foto = rows.reduce((a, x) => a + (x.v ? x.v.slots.filter(y => y.url).length : 0), 0);
  $("ringkas").textContent = `${fmtTgl(tgl)}: ${sudah} dari ${SECTIONS.length} bagian terkirim, total ${foto} foto.`;
  $("rekap").innerHTML = rows.map(({ s, v }) => {
    const n = v ? v.slots.filter(y => y.url).length : 0;
    return `<tr><td>${s.no}</td><td>${esc(s.title)}</td><td>${n}</td><td>${v ? "Terkirim" : "Belum"}</td></tr>`;
  }).join("");
  $("laporan-secs").innerHTML = rows.map(({ s, v }) => `
    <div class="card">
      <div class="sechead">
        <h2>${s.no}. ${esc(s.title)}</h2>
        <span class="badge ${v ? "ok" : ""}">${v ? "Terkirim" : "Belum"}</span>
      </div>
      <p class="meta">${v ? "Diperbarui: " + esc(waktuLokal(v.updated_at)) : "Belum ada foto untuk bagian ini."}</p>
      ${v ? `<div class="photos">${v.slots.map(x => x.url
        ? `<figure><a href="${esc(x.url)}" target="_blank"><img src="${esc(x.url)}" alt="${esc(x.label)}"></a><figcaption>${esc(x.label)}</figcaption></figure>`
        : `<figure><div class="ph">${esc(x.label)}: belum ada</div></figure>`).join("")}</div>` : ""}
    </div>`).join("");
}

async function kirim(no) {
  const s = secOf(no), labs = labelsOf(s);
  const old = (reports[no] && reports[no].slots) || [];
  const pd = pending[no] || {};
  setMsg(no, "Mengunggah foto asli, mohon tunggu...");
  try {
    const slots = [];
    for (let i = 0; i < labs.length; i++) {
      const p = pd[i];
      if (p && p.file) {
        const path = `${tgl}/${no}/${i + 1}_${Date.now()}_${safeName(p.file.name)}`;
        const { error } = await sb.storage.from(CONFIG.BUCKET).upload(path, p.file, { contentType: p.file.type, upsert: false });
        if (error) throw error;
        const url = sb.storage.from(CONFIG.BUCKET).getPublicUrl(path).data.publicUrl;
        slots.push({ label: labs[i], url });
      } else if (p && p.fromUrl) {
        slots.push({ label: labs[i], url: p.fromUrl });
      } else if (old[i] && old[i].url) {
        slots.push({ label: labs[i], url: old[i].url });
      } else {
        slots.push({ label: labs[i], url: "" });
      }
    }
    const { error } = await sb.from("reports").upsert({
      id: `${tgl}_${no}`,
      tanggal: tgl,
      no,
      title: s.title,
      slots,
      dikirim_oleh: me.id,
      updated_at: new Date().toISOString()
    });
    if (error) throw error;
    await log("kirim_daily", `${s.title} (${tgl})`);
    delete pending[no];
    msgs[no] = "Tersimpan. Laporan sudah tampil di tab Laporan Daily.";
    await loadReports();
    await cekSelesai();
  } catch (err) {
    setMsg(no, "Gagal menyimpan: " + err.message);
  }
}

async function isiKurang(no) {
  const labs = labelsOf(secOf(no));
  const cur = (reports[no] && reports[no].slots) || [];
  const { data, error } = await sb.from("reports").select("*")
    .eq("no", no).lt("tanggal", tgl).order("tanggal", { ascending: false }).limit(1);
  if (error) return setMsg(no, "Gagal: " + error.message);
  const prev = data && data[0];
  if (!prev) return setMsg(no, "Belum ada laporan sebelumnya untuk bagian ini.");

  pending[no] = pending[no] || {};
  let n = 0;
  labs.forEach((_, i) => {
    const pv = prev.slots && prev.slots[i];
    const sudahAda = pending[no][i] || (cur[i] && cur[i].url);
    if (pv && pv.url && !sudahAda) {
      pending[no][i] = { fromUrl: pv.url, url: pv.url };
      n++;
    }
  });
  setMsg(no, n ? `${n} foto diisi dari laporan ${prev.tanggal}. Tekan Kirim untuk menyimpan.`
               : "Tidak ada slot kosong yang bisa diisi.");
}

function pesanBagian(no) {
  const s = secOf(no), v = reports[no];
  const daftar = v.slots.map(x => `- ${x.label}${x.url ? "" : " (kosong)"}`).join("\n");
  return `*DAILY CHECKING OUTLET TENGGILIS*
${s.no}. ${s.title}
Tanggal : ${fmtTgl(v.tanggal)}
Foto : ${v.slots.filter(x => x.url).length} dari ${v.slots.length}
${daftar}

Laporan lengkap: ${linkLaporan(tgl)}`;
}

async function salinWA(no) {
  if (!reports[no]) return;
  await copyText(pesanBagian(no));
  setMsg(no, "Pesan sudah disalin. Tempel di grup WhatsApp.");
  window.open(CONFIG.WA_GRUP, "_blank");
}

async function cekSelesai() {
  if (!SECTIONS.every(s => reports[s.no])) return cekHarian();
  const sections = SECTIONS.map(s => ({
    no: s.no,
    title: s.title,
    slots: reports[s.no].slots,
    updated_at: reports[s.no].updated_at
  }));
  const { error } = await sb.from("laporan_harian").upsert({
    tanggal: tgl, sections, selesai_at: new Date().toISOString()
  });
  if (error) {
    $("banner").innerHTML = `<span>Gagal membuat laporan harian: ${esc(error.message)}</span>`;
    return;
  }
  await log("laporan_harian_selesai", tgl);
  await cekHarian();
}

async function cekHarian() {
  const { data } = await sb.from("laporan_harian").select("tanggal").eq("tanggal", tgl).maybeSingle();
  if (!data) { $("banner").innerHTML = ""; return; }
  const link = linkLaporan(tgl);
  $("banner").innerHTML = `
    <div>
      <strong>Laporan harian ${esc(fmtTgl(tgl))} sudah lengkap.</strong>
      <div class="meta">${esc(link)}</div>
    </div>
    <div class="btnrow" style="margin:0">
      <a class="btn" href="${esc(link)}" target="_blank">Buka laporan</a>
      <button class="secondary" data-copylink="${esc(link)}">Salin link</button>
    </div>`;
}

// ===== shift =====
function ketShift(d) {
  if (d.pilihan === "Izin") return `Digantikan oleh: ${d.izinPengganti || "-"}`;
  if (d.pilihan === "Longshift") return `Menggantikan: ${d.menggantikan || "-"}`;
  if (d.pilihan === "Ngelongshift") return `Bagian: ${d.bagian}, menggantikan: ${d.menggantikan || "-"}`;
  return "-";
}

async function loadShifts() {
  const { data, error } = await sb.from("shifts").select("*").order("tanggal");
  if (error) return;
  shifts = (data || []).map(d => ({
    id: d.id, nama: d.nama, jobdesk: d.jobdesk, tanggal: d.tanggal, pilihan: d.pilihan,
    izinPengganti: d.izin_pengganti, bagian: d.bagian, menggantikan: d.menggantikan
  }));
  renderShift();
}

function renderShift() {
  if (!me) return;
  const isAdmin = me.role === "admin";
  const sorted = [...shifts];

  $("jd-body").innerHTML = sorted.map((d, n) => `<tr>
    <td>${n + 1}</td><td>${esc(d.tanggal)}</td><td>${esc(d.nama)}</td><td>${esc(d.jobdesk)}</td>
    <td>${esc(d.pilihan)}</td><td>${esc(ketShift(d))}</td>
    <td>${isAdmin ? `<button class="danger" data-del="${esc(d.id)}">Hapus</button>` : "-"}</td></tr>`).join("");
  $("jd-empty").textContent = shifts.length ? "" : "Belum ada data shift.";

  $("sh-list").innerHTML = sorted.slice(-5).reverse().map(d =>
    `<div class="row"><strong>${esc(d.pilihan)}</strong> · ${esc(d.nama)} · ${esc(d.jobdesk)} · ${esc(d.tanggal)}<div class="note">${esc(ketShift(d))}</div></div>`
  ).join("") || '<p class="note">Belum ada input.</p>';

  const jobs = ["Operator", "Customer Service"];
  const pil = ["Shift 1", "Shift 2", "Izin", "Longshift", "Ngelongshift"];
  $("rs-body").innerHTML = jobs.map(j => {
    const rows = shifts.filter(d => d.jobdesk === j);
    return `<tr><td>${j}</td>${pil.map(p => `<td>${rows.filter(d => d.pilihan === p).length}</td>`).join("")}<td><strong>${rows.length}</strong></td></tr>`;
  }).join("");
  $("rs-izin").innerHTML = sorted.filter(d => d.pilihan === "Izin").map(d =>
    `<tr><td>${esc(d.tanggal)}</td><td>${esc(d.nama)}</td><td>${esc(d.jobdesk)}</td><td>${esc(d.izinPengganti)}</td></tr>`
  ).join("") || '<tr><td colspan="4" class="note">Belum ada izin.</td></tr>';
  $("rs-long").innerHTML = sorted.filter(d => d.pilihan === "Longshift" || d.pilihan === "Ngelongshift").map(d =>
    `<tr><td>${esc(d.tanggal)}</td><td>${esc(d.nama)}</td><td>${esc(d.pilihan)}</td><td>${esc(d.bagian)}</td><td>${esc(d.menggantikan)}</td></tr>`
  ).join("") || '<tr><td colspan="5" class="note">Belum ada data longshift.</td></tr>';
}

function updateShiftForm() {
  const p = $("sh-pil").value;
  $("sh-izin-box").hidden = p !== "Izin";
  $("sh-long-box").hidden = !(p === "Longshift" || p === "Ngelongshift");
  $("sh-hint").textContent = { "Shift 1": "Shift 1: 13.00 - 17.00", "Shift 2": "Shift 2: 17.00 - 21.00" }[p] || "";
}

function buatTemplateShift(d) {
  let baris = `*AMBIL SHIFT*\nNama : ${d.nama}\nJobdesk : ${d.jobdesk}\nTanggal : ${fmtTgl(d.tanggal)}\nShift : ${d.pilihan}`;
  if (d.pilihan === "Izin") baris += `\nDigantikan oleh : ${d.izinPengganti || "-"}`;
  if (d.pilihan === "Longshift") baris += `\nMenggantikan : ${d.menggantikan || "-"}`;
  if (d.pilihan === "Ngelongshift") baris += `\nBagian : ${d.bagian}\nMenggantikan : ${d.menggantikan || "-"}`;
  return baris + "\n\nSudah tercatat di jadwal shift. Terima kasih.";
}

function tampilkanTemplateShift(d) {
  shiftTerakhir = d;
  $("sh-template").textContent = buatTemplateShift(d);
  $("sh-template-box").hidden = false;
  $("sh-wa-status").textContent = "";
}

$("sh-pil").addEventListener("change", updateShiftForm);

$("sh-form").addEventListener("submit", async e => {
  e.preventDefault();
  const p = $("sh-pil").value;
  const rec = {
    nama: $("sh-nama").value.trim(),
    jobdesk: $("sh-job").value,
    tanggal: $("sh-tgl").value,
    pilihan: p,
    izin_pengganti: p === "Izin" ? $("sh-izin-peng").value.trim() : "",
    bagian: p === "Ngelongshift" ? $("sh-bagian").value : (p === "Longshift" ? $("sh-job").value : ""),
    menggantikan: (p === "Longshift" || p === "Ngelongshift") ? $("sh-gantikan").value.trim() : "",
    dibuat_oleh: me.id
  };
  const { error } = await sb.from("shifts").insert(rec);
  if (error) return alert("Gagal menyimpan: " + error.message);

  await log("tambah_shift", `${rec.nama} - ${rec.pilihan} (${rec.tanggal})`);
  tampilkanTemplateShift({
    nama: rec.nama, jobdesk: rec.jobdesk, tanggal: rec.tanggal, pilihan: rec.pilihan,
    izinPengganti: rec.izin_pengganti, bagian: rec.bagian, menggantikan: rec.menggantikan
  });
  e.target.reset();
  $("sh-tgl").value = tgl;
  updateShiftForm();
  await loadShifts();
});

$("sh-wa").addEventListener("click", async () => {
  if (!shiftTerakhir) return;
  const ok = await copyText(buatTemplateShift(shiftTerakhir));
  $("sh-wa-status").textContent = ok ? "Pesan sudah disalin. Tempel di grup WhatsApp." : "Salin manual dari kotak template.";
  window.open(CONFIG.WA_GRUP, "_blank");
});

$("jd-body").addEventListener("click", async e => {
  const id = e.target.dataset.del;
  if (!id || me.role !== "admin" || !confirm("Hapus data shift ini?")) return;
  const { error } = await sb.from("shifts").delete().eq("id", id);
  if (error) return alert("Gagal menghapus: " + error.message);
  await log("hapus_shift", id);
  await loadShifts();
});

$("btn-csv").addEventListener("click", () => {
  const header = ["Tanggal", "Nama", "Jobdesk", "Pilihan", "Izin Pengganti", "Bagian", "Menggantikan"];
  const rows = shifts.map(d => [d.tanggal, d.nama, d.jobdesk, d.pilihan, d.izinPengganti, d.bagian, d.menggantikan]);
  const csv = [header, ...rows]
    .map(r => r.map(c => `"${String(c ?? "").replace(/"/g, '""')}"`).join(","))
    .join("\r\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `rekap-shift-${todayISO()}.csv`;
  a.click();
});

// ===== dokumentasi =====
function buatDok(namaFile, nama) {
  const jenis = $("dk-jenis").value;
  return `*DOKUMENTASI - ${jenis.toUpperCase()}*
Tanggal : ${tglNow()}
Nama : ${nama || $("dk-nama").value.trim() || "(nama)"}
Jenis : ${jenis}
Nama file : ${namaFile || "(nama file)"}
Keterangan : ${$("dk-ket").value.trim() || "-"}

Sudah mengirim ${jenis.toLowerCase()}. Mohon dicek. Terima kasih.`;
}

function cekDok() {
  const f = $("dk-file").files[0];
  $("dk-kirim").disabled = !f;
  $("dk-prev").value = buatDok(f && f.name);
}

["dk-nama", "dk-ket"].forEach(id => $(id).addEventListener("input", cekDok));
$("dk-jenis").addEventListener("change", cekDok);
$("dk-file").addEventListener("change", cekDok);

$("dk-kirim").addEventListener("click", async () => {
  const f = $("dk-file").files[0];
  const nama = $("dk-nama").value.trim();
  if (!f) return;
  if (!nama) return alert("Isi nama dulu.");
  const jenis = $("dk-jenis").value;

  $("dk-status").textContent = "Mengunggah file, mohon tunggu...";
  const path = `dokumentasi/${todayISO()}/${Date.now()}_${safeName(f.name)}`;
  const { error: upErr } = await sb.storage.from(CONFIG.BUCKET).upload(path, f, { contentType: f.type, upsert: false });
  if (upErr) return $("dk-status").textContent = "Gagal mengunggah: " + upErr.message;

  const { error: dbErr } = await sb.from("dokumentasi").insert({
    nama, jenis, nama_file: f.name, keterangan: $("dk-ket").value.trim(), dikirim_oleh: me.id
  });
  if (dbErr) return $("dk-status").textContent = "Gagal mencatat: " + dbErr.message;

  await log("upload_dokumentasi", `${jenis}: ${f.name}`);
  await copyText(buatDok(f.name, nama));
  $("dk-status").textContent = "File terunggah dan template disalin. Tempel di grup WhatsApp.";
  window.open(CONFIG.WA_GRUP, "_blank");
});

// ===== riwayat (admin) =====
async function loadLog() {
  if (me.role !== "admin") return;
  const { data, error } = await sb.from("activity_log").select("*")
    .order("created_at", { ascending: false }).limit(200);
  if (error) {
    $("rw-body").innerHTML = `<tr><td colspan="4" class="note">Gagal memuat: ${esc(error.message)}</td></tr>`;
    return;
  }
  $("rw-body").innerHTML = (data || []).map(r => `<tr>
    <td>${esc(waktuLokal(r.created_at))}</td><td>${esc(r.nama)}</td><td>${esc(r.aksi)}</td><td>${esc(r.detail)}</td>
  </tr>`).join("") || '<tr><td colspan="4" class="note">Belum ada aktivitas.</td></tr>';
}

// ===== kelola akun (admin) =====
async function loadAkun() {
  if (me.role !== "admin") return;
  const { data, error } = await sb.from("profiles").select("*").order("created_at");
  if (error) return;
  $("ak-body").innerHTML = (data || []).map(p => {
    const bisaUbah = p.role === "crew";
    return `<tr>
      <td>${esc(p.username)}</td>
      <td>${esc(p.nama)}</td>
      <td>${p.role === "admin" ? "Admin" : "Crew"}</td>
      <td>${esc(p.jobdesk || "-")}</td>
      <td>${p.aktif ? "Aktif" : "Nonaktif"}</td>
      <td>${bisaUbah
        ? `<button class="secondary" data-toggle="${esc(p.id)}" data-user="${esc(p.username)}" data-aktif="${p.aktif}">${p.aktif ? "Nonaktifkan" : "Aktifkan"}</button>`
        : "-"}</td>
    </tr>`;
  }).join("");
}

$("ak-body").addEventListener("click", async e => {
  const id = e.target.dataset.toggle;
  if (!id) return;
  const aktifSekarang = e.target.dataset.aktif === "true";
  const { error } = await sb.from("profiles").update({ aktif: !aktifSekarang }).eq("id", id);
  if (error) return alert("Gagal: " + error.message);
  await log(aktifSekarang ? "nonaktifkan_akun" : "aktifkan_akun", e.target.dataset.user);
  loadAkun();
});

$("ak-buat").addEventListener("click", async () => {
  const body = {
    username: $("ak-user").value.trim(),
    password: $("ak-pass").value,
    nama: $("ak-nama").value.trim(),
    jobdesk: $("ak-job").value
  };
  $("ak-status").textContent = "Membuat akun...";
  const { data: { session } } = await sb.auth.getSession();
  try {
    const res = await fetch(CONFIG.FUNCTION_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + session.access_token,
        "apikey": CONFIG.SUPABASE_ANON_KEY
      },
      body: JSON.stringify(body)
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) return $("ak-status").textContent = "Gagal: " + (out.error || res.status);
    $("ak-status").textContent = `Akun ${out.username} berhasil dibuat.`;
    $("ak-user").value = "";
    $("ak-pass").value = "";
    $("ak-nama").value = "";
    loadAkun();
  } catch (err) {
    $("ak-status").textContent = "Gagal menghubungi server: " + err.message;
  }
});

// ===== navigasi & event umum =====
document.querySelectorAll("nav.tabs button").forEach(b =>
  b.addEventListener("click", () => { location.hash = b.dataset.v; showView(b.dataset.v); }));
window.addEventListener("hashchange", () => showView(location.hash.slice(1) || "input"));

$("btn-logout").addEventListener("click", async () => {
  await sb.auth.signOut();
  location.replace("login.html");
});

$("tgl").addEventListener("change", e => setTanggal(e.target.value));
$("tgl2").addEventListener("change", e => setTanggal(e.target.value));

$("sections").addEventListener("change", e => {
  const t = e.target;
  if (!t.classList.contains("pick") || !t.files[0]) return;
  const no = Number(t.dataset.no), i = Number(t.dataset.i);
  (pending[no] ||= {})[i] = { file: t.files[0], url: URL.createObjectURL(t.files[0]) };
  renderInput();
});

$("sections").addEventListener("click", e => {
  const t = e.target;
  if (t.dataset.send) kirim(Number(t.dataset.send));
  else if (t.dataset.fill) isiKurang(Number(t.dataset.fill));
  else if (t.dataset.wa) salinWA(Number(t.dataset.wa));
});

$("banner").addEventListener("click", async e => {
  const link = e.target.dataset.copylink;
  if (!link) return;
  if (!(await copyText(link))) alert("Salin link ini: " + link);
  else e.target.textContent = "Tersalin";
});

$("btn-share").addEventListener("click", async () => {
  const link = linkLaporan(tgl);
  if (!(await copyText(link))) alert("Salin link ini: " + link);
  else alert("Link laporan sudah disalin.");
});

init();
