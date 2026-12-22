# ISL

Website for ISL, The Institute of Spiritual Learning, **www.islearning.org** (set in `CNAME`).

## Structure

Static pages with no build step. Sign-in, courses and payments use Supabase.

- `index.html`, `courses.html`: home page and course list
- `courses/`: one page for each of the seven courses
- `signin.html`, `reset-password.html`: sign-in and password pages
- `account.html`, `my-account.html`, `course-room.html`, `tutorial-booking.html`: pages for signed-in students
- `mark-work.html`, `students.html`: pages for the tutor
- `terms.html`, `privacy.html`: legal pages
- `assets/css/site.css`: shared stylesheet
- `assets/js/site-nav.js`: header, logo, menus and the sign-in link on every page
- `assets/js/supabase-client.js`: the shared Supabase connection
- `assets/js/annotations.js`: tutor comments, shown in `mark-work.html` and `course-room.html`
- `images/og/`: preview images for shared links
- `robots.txt`, `sitemap.xml`: search engine files

## Supabase

The browser uses the publishable key in `supabase-client.js`, which is meant to be public. Never put a secret or service key in this repo.

Four Supabase Edge Functions are called from the pages: `create-order` and `capture-order` (PayPal checkout), `send-enquiry` (enquiry form) and `notify-edit`. Their source and the database definitions are not in this repo.

## Adding a page

Load `supabase-client.js` before `site-nav.js`. The markup the header needs is described at the top of `site-nav.js`. Add public pages to `sitemap.xml`, and mark pages for signed-in users `noindex`.

## Run locally

There is no build step. From the repo folder:

```
python -m http.server 8000
```

Then open `http://localhost:8000`.

## Licence

GNU General Public License, version 3. See `LICENSE`.
