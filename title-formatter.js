/**
 * Title and search tag formatting utility functions.
 */

function normalizeSearchFilterQuery(rawQuery) {
    const query = String(rawQuery || '').trim().toLowerCase();
    if (!query) return '';
    if (query === '#ハイレゾ') return 'flac';
    return query.startsWith('.') ? query.slice(1) : query;
}

function doesSearchQueryMatchTag(tagText, currentSearchQuery) {
    if (!currentSearchQuery || !tagText) return false;
    const query = normalizeSearchFilterQuery(currentSearchQuery);
    return query.length > 0 && normalizeSearchFilterQuery(tagText) === query;
}

function formatPlaylistTitleParts(text) {
    const raw = String(text || '').trim();
    if (!raw) {
        return { titleText: '', tagParts: [] };
    }

    let remaining = raw;
    const tagParts = [];

    // 丸括弧 ( ... )
    remaining = remaining.replace(/\s*\(([^)]*)\)/g, (_, inner) => {
        const part = inner.trim();
        if (part) tagParts.push(part);
        return '';
    });

    // 角括弧 [ ... ]
    remaining = remaining.replace(/\s*\[([^\]]*)\]/g, (_, inner) => {
        const part = inner.trim();
        if (part) tagParts.push(part);
        return '';
    });

    // 末尾のダッシュ / ハイフンタグ
    const dashTagMatch = remaining.match(/^(.*)\s+(?:--|—|–|-)\s+([^-–—\s][\s\S]*?)\s*$/u);
    if (dashTagMatch) {
        const titlePart = dashTagMatch[1].trim();
        const tagPart = dashTagMatch[2].trim();
        if (titlePart && tagPart) {
            tagParts.push(tagPart);
            remaining = titlePart;
        }
    }

    const titleText = remaining.trim() || raw;
    return { titleText, tagParts };
}

module.exports = {
    normalizeSearchFilterQuery,
    doesSearchQueryMatchTag,
    formatPlaylistTitleParts
};
