// History page. Depends on common.js. Posts are stored by the backend.

let filter = 'all';
let entries = [];

// The auto-poster sends one request per account (text sized per platform), so
// one blog post becomes several entries. Merge entries that share the same
// first URL, were created within GROUP_WINDOW_MS, and target different accounts.
const GROUP_WINDOW_MS = 60 * 60 * 1000;

function groupKey(entry) {
    const m = /https?:\/\/[^\s]+/.exec(entry.content || '');
    return m ? m[0] : null;
}

function groupEntries(list) {
    const groups = [];
    for (const e of list) {
        const results = (e.results || []).map((r) => ({ ...r, _content: e.content }));
        const key = groupKey(e);
        const t = new Date(e.created_at).getTime();
        const g = key && groups.find((x) =>
            x.key === key &&
            Math.abs(x.time - t) <= GROUP_WINDOW_MS &&
            !results.some((r) => x.results.some((y) => y.account_id === r.account_id)));
        if (g) {
            g.ids.push(e.id);
            g.results.push(...results);
            g.media_count = Math.max(g.media_count, e.media_count || 0);
            if ((e.content || '').length > g.content.length) g.content = e.content;
        } else {
            groups.push({
                key, time: t, id: e.id, ids: [e.id], content: e.content || '',
                created_at: e.created_at, media_count: e.media_count || 0, results,
            });
        }
    }
    return groups;
}

document.addEventListener('DOMContentLoaded', () => {
    load();

    document.querySelectorAll('[data-filter]').forEach((btn) => {
        btn.addEventListener('click', () => {
            filter = btn.dataset.filter;
            document.querySelectorAll('[data-filter]').forEach((b) =>
                b.setAttribute('aria-pressed', String(b === btn)));
            render();
        });
    });

    document.getElementById('clear-history').addEventListener('click', async () => {
        if (entries.length === 0) return;
        if (!confirm('Delete all post history? This cannot be undone.')) return;
        try {
            await History.clear();
            entries = [];
            render();
        } catch (error) {
            toast(error.message, 'error');
        }
    });

    document.getElementById('history-list').addEventListener('click', async (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const entry = groupEntries(entries).find((x) => x.id === btn.dataset.id);
        if (!entry) return;

        if (btn.dataset.action === 'delete') {
            try {
                for (const id of entry.ids) await History.remove(id);
                entries = entries.filter((x) => !entry.ids.includes(x.id));
                render();
            } catch (error) {
                toast(error.message, 'error');
            }
        } else if (btn.dataset.action === 'reuse') {
            localStorage.setItem(DRAFT_KEY, JSON.stringify({ content: entry.content, accountIds: null }));
            window.location.href = 'index.html';
        } else if (btn.dataset.action === 'retry') {
            const failed = entry.results.filter((r) => !r.success);
            const failedIds = failed.map((r) => r.account_id);
            localStorage.setItem(DRAFT_KEY, JSON.stringify({ content: failed[0]._content, accountIds: failedIds }));
            window.location.href = 'index.html';
        }
    });
});

async function load() {
    const host = document.getElementById('history-list');
    host.innerHTML = '<div class="card empty">Loading…</div>';
    try {
        entries = (await History.list()) || [];
    } catch (error) {
        host.innerHTML = `<div class="card empty">Failed to load history. ${esc(error.message)}</div>`;
        return;
    }
    render();
}

function overallBadge(results) {
    const failed = results.filter((r) => !r.success).length;
    if (failed === 0) return '<span class="badge badge-ok">All posted</span>';
    if (failed === results.length) return '<span class="badge badge-err">Failed</span>';
    return `<span class="badge badge-warn">${failed} failed</span>`;
}

function renderResultChip(r) {
    const p = platformInfo(r.provider);
    const name = r.display_name || p.label;
    const url = r.success ? safeUrl(r.post_url) : '';
    const cls = `chip ${r.success ? 'chip-ok' : 'chip-err'}`;
    const inner = `<span aria-hidden="true">${p.icon}</span><span>${esc(name)}</span>${url ? '<span aria-hidden="true">↗</span>' : ''}`;
    if (url) {
        return `<a class="${cls}" href="${esc(url)}" target="_blank" rel="noopener" title="${esc(p.label)}: view post">${inner}</a>`;
    }
    const title = r.success ? `${p.label}: posted` : `${p.label}: ${r.error || 'Unknown error'}`;
    return `<span class="${cls}" title="${esc(title)}">${inner}</span>`;
}

function renderErrors(results) {
    return results.filter((r) => !r.success).map((r) =>
        `<div class="result-sub chip-error-text">${esc(platformInfo(r.provider).label)}: ${esc(r.error || 'Unknown error')}</div>`
    ).join('');
}

function render() {
    const host = document.getElementById('history-list');
    let shown = groupEntries(entries);
    if (filter === 'failed') {
        shown = shown.filter((e) => (e.results || []).some((r) => !r.success));
    }

    if (shown.length === 0) {
        host.innerHTML = `<div class="card empty">${
            filter === 'failed' ? 'No failed posts.' : 'No posts yet. <a href="index.html">Compose your first post</a>.'
        }</div>`;
        return;
    }

    host.innerHTML = shown.map((entry) => {
        const results = entry.results || [];
        const hasFailure = results.some((r) => !r.success);
        const media = entry.media_count ? ` · 📎 ${entry.media_count}` : '';
        return `
            <article class="card history-item">
                <div class="history-head">
                    <span title="${esc(new Date(entry.created_at).toLocaleString())}">${esc(timeAgo(entry.created_at))}${media}</span>
                    ${overallBadge(results)}
                </div>
                <div class="history-content">${esc(entry.content)}</div>
                <div class="chip-list">${results.map(renderResultChip).join('')}</div>
                ${renderErrors(results)}
                <div class="history-actions">
                    ${hasFailure ? `<button type="button" class="btn btn-sm" data-action="retry" data-id="${esc(entry.id)}">Retry failed</button>` : ''}
                    <button type="button" class="btn btn-ghost btn-sm" data-action="reuse" data-id="${esc(entry.id)}">Reuse</button>
                    <button type="button" class="btn btn-danger btn-sm" data-action="delete" data-id="${esc(entry.id)}" style="margin-left:auto">Delete</button>
                </div>
            </article>`;
    }).join('');
}
