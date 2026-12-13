// ============================================================
// Shared Supabase client — loaded on every page that needs auth
// or gated content. Uses the publishable (client-safe) key only.
// ============================================================
const SUPABASE_URL = "https://rzvdpeodhzacwsccymmb.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_2Yk8VUHYT9CcA0p_fmt_HQ_Kwv6t-Rz";

// Loaded via <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
// before this file, which exposes the global `supabase` factory.
if (typeof supabase === "undefined") {
  console.error("Supabase SDK failed to load — check your network connection.");
  document.addEventListener("DOMContentLoaded", () => {
    const banner = document.createElement("div");
    banner.style.cssText = "background:#fdf0ef;border-bottom:1px solid #c0392b;color:#c0392b;text-align:center;padding:10px;font-family:Arial,sans-serif;font-size:.9rem;";
    banner.textContent = "We couldn't connect to our account system. Please check your connection and refresh the page.";
    document.body.prepend(banner);
  });
}
const sb = typeof supabase !== "undefined" ? supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

// ---- Small shared helpers used across pages ----

async function getCurrentUser() {
  const { data: { user } } = await sb.auth.getUser();
  return user;
}

async function requireAuth(redirectTo = "signin.html") {
  const user = await getCurrentUser();
  if (!user) {
    const returnTo = encodeURIComponent(window.location.pathname + window.location.search);
    window.location.href = `${redirectTo}?returnTo=${returnTo}`;
    return null;
  }
  return user;
}

async function getMyPurchases() {
  const { data, error } = await sb
    .from("purchases")
    .select("course_id, status, created_at")
    .eq("status", "paid");
  if (error) { console.error(error); return []; }
  return data;
}

async function hasPurchased(courseId) {
  const purchases = await getMyPurchases();
  return purchases.some(p => p.course_id === courseId);
}

async function getGatedContent(courseId) {
  // RLS on course_content only returns rows if this user has a
  // paid purchase for this course — no client-side check needed
  // to keep it secure, but we still gate the UI nicely too.
  const { data, error } = await sb
    .from("course_content")
    .select("id, week_number, title, body, download_url, storage_path, content_type, sort_order")
    .eq("course_id", courseId)
    .order("sort_order", { ascending: true });
  if (error) { console.error(error); return []; }
  return data;
}

// Workbook PDFs live in a PRIVATE Storage bucket, not a public URL —
// a plain public link never expires and can't be revoked once a
// purchaser has it (they could repost or share it indefinitely). A
// signed URL is generated fresh, per request, and only succeeds if
// storage.objects' own RLS policy confirms this user has a paid
// purchase for the course the object's folder belongs to (see
// migration_course_content_storage_path.sql) — the same guarantee
// course_content's own RLS gives every other gated field. It expires
// quickly (default 60s, just long enough to start the download); the
// downloaded file itself is the student's to keep after that.
const WORKBOOK_BUCKET = "course-workbooks";

async function getWorkbookSignedUrl(storagePath, expirySeconds = 60) {
  const { data, error } = await sb.storage
    .from(WORKBOOK_BUCKET)
    .createSignedUrl(storagePath, expirySeconds);
  if (error) { console.error(error); return { error }; }
  return { url: data.signedUrl };
}

async function markAttempted(contentId) {
  const user = await getCurrentUser();
  if (!user) return;
  await sb.from("progress").upsert({ user_id: user.id, content_id: contentId });
}

// Saves a student's written exercise text and marks that content item
// attempted in the same call. Requires the progress.reflection_text
// column added by migration_course_room.sql.
async function saveReflection(contentId, text) {
  const user = await getCurrentUser();
  if (!user) return { error: "Not signed in" };
  const { error } = await sb.from("progress").upsert({
    user_id: user.id, content_id: contentId, reflection_text: text, attempted_at: new Date().toISOString(),
  });
  if (!error) notifyTutorOfEdit(contentId); // tutor alert if this changed an already-commented answer
  return { error };
}

// Asks the notify-edit function to email the tutor if this save changed an
// answer after the tutor's last comment. The server decides; fire and forget.
async function notifyTutorOfEdit(contentId) {
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return;
    await fetch(`${SUPABASE_URL}/functions/v1/notify-edit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${session.access_token}` },
      body: JSON.stringify({ contentId }),
    });
  } catch (e) { /* the save itself already succeeded */ }
}

async function getBookingEligibility() {
  const { data, error } = await sb.from("booking_eligibility").select("course_id");
  if (error) { console.error(error); return []; }
  return data.map(r => r.course_id);
}

// The signed-in user's account type — 'private' or 'business' —
// set once at sign-up (see migration_catalog_account_type.sql).
// Signed-out visitors are treated as 'private', which is today's
// public catalog default.
async function getAccountType() {
  const user = await getCurrentUser();
  if (!user) return 'private';
  const { data, error } = await sb.from("profiles").select("account_type").eq("id", user.id).single();
  if (error || !data || !data.account_type) return 'private';
  return data.account_type;
}

// ---- Marking tool (requires migration_marking_tool.sql) ----

// Whether the signed-in user is allowed to mark student work.
// Relies on profiles.is_admin — RLS on that column's table still
// applies, so a non-admin simply reads their own (false) row.
async function isAdmin() {
  const user = await getCurrentUser();
  if (!user) return false;
  const { data, error } = await sb.from("profiles").select("is_admin").eq("id", user.id).single();
  if (error || !data) return false;
  return !!data.is_admin;
}

// Every submitted exercise/reflection across every student and
// course, newest first. Only returns rows at all if the caller is
// an admin — RLS enforces that server-side regardless of this
// client-side gate.
async function getAllSubmissions() {
  const { data, error } = await sb
    .from("progress")
    .select(`
      user_id, content_id, attempted_at, reflection_text,
      profiles ( email, full_name ),
      course_content ( title, body, week_number, content_type, course_id, courses ( title ) )
    `)
    .not("reflection_text", "is", null)
    .order("attempted_at", { ascending: false });
  if (error) { console.error(error); return []; }
  return data;
}

// Comments on one student's submission for one piece of content,
// in reading order.
async function getComments(contentId, studentId) {
  const { data, error } = await sb
    .from("comments")
    .select("id, start_offset, end_offset, quoted_text, comment_text, created_at")
    .eq("content_id", contentId)
    .eq("student_id", studentId)
    .order("start_offset", { ascending: true });
  if (error) { console.error(error); return []; }
  return data;
}

async function addComment({ contentId, studentId, startOffset, endOffset, quotedText, commentText }) {
  const user = await getCurrentUser();
  if (!user) return { error: "Not signed in" };
  const { data, error } = await sb.from("comments").insert({
    content_id: contentId, student_id: studentId,
    start_offset: startOffset, end_offset: endOffset,
    quoted_text: quotedText, comment_text: commentText,
    created_by: user.id,
  }).select().single();
  return { data, error };
}

async function deleteComment(commentId) {
  const { error } = await sb.from("comments").delete().eq("id", commentId);
  return { error };
}

// Version of the withdrawal-consent wording shown at checkout. Must match
// CONSENT_VERSION in the create-order Edge Function, which holds the exact
// text that gets recorded in checkout_consents.
const CONSENT_VERSION = "2026-12-12";

async function createPayPalOrder(courseId, consent) {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) throw new Error("Not signed in");

  const res = await fetch(`${SUPABASE_URL}/functions/v1/create-order`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${session.access_token}` },
    body: JSON.stringify({ courseId, consent: consent === true, consentVersion: CONSENT_VERSION }),
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || "Could not start checkout");
  return result.orderId;
}

async function capturePayPalOrder(orderId, courseId) {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) throw new Error("Not signed in");

  const res = await fetch(`${SUPABASE_URL}/functions/v1/capture-order`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${session.access_token}` },
    body: JSON.stringify({ orderId, courseId }),
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || "Payment could not be confirmed");
  return result;
}
