/**
 * Song sorting functions and modes.
 */

const SORT_MODES = [
    { key: 'none',     label: '追加順' },
    { key: 'title',    label: '曲名順' },
    { key: 'artist',   label: 'アーティスト順' },
    { key: 'filename', label: 'ファイル名順' },
    { key: 'track',    label: 'トラックナンバー順' },
];

function getTrackNumber(file, meta) {
    if (meta && typeof meta.trackNumber === 'number' && meta.trackNumber > 0) {
        return meta.trackNumber;
    }
    const fileName = file.split(/[\\/]/).pop() || '';
    const match = fileName.match(/^(\d{1,3})[\s._-]/);
    if (match) {
        const num = parseInt(match[1], 10);
        if (!isNaN(num) && num > 0) return num;
    }
    return 0;
}

function getDiskNumber(file, meta) {
    if (meta && typeof meta.diskNumber === 'number' && meta.diskNumber > 0) {
        return meta.diskNumber;
    }
    const match = file.match(/(?:disc|cd)\s*(\d+)/i);
    if (match) {
        const num = parseInt(match[1], 10);
        if (!isNaN(num) && num > 0) return num;
    }
    return 1;
}

function getAlbumName(file, meta) {
    if (meta && meta.album && meta.album !== 'Unknown Album') {
        return meta.album.trim();
    }
    return '';
}

function compareSongsByTrack(a, b, metadataCache = {}) {
    const ma = metadataCache[a];
    const mb = metadataCache[b];

    const albumA = getAlbumName(a, ma);
    const albumB = getAlbumName(b, mb);

    if (albumA && albumB && albumA !== albumB) {
        const cmpAlbum = albumA.localeCompare(albumB, 'ja', { numeric: true, sensitivity: 'base' });
        if (cmpAlbum !== 0) return cmpAlbum;
    } else if (albumA && !albumB) {
        return -1;
    } else if (!albumA && albumB) {
        return 1;
    }

    const diskA = getDiskNumber(a, ma);
    const diskB = getDiskNumber(b, mb);
    if (diskA !== diskB) {
        return diskA - diskB;
    }

    const trackA = getTrackNumber(a, ma);
    const trackB = getTrackNumber(b, mb);
    if (trackA > 0 && trackB > 0) {
        if (trackA !== trackB) return trackA - trackB;
    } else if (trackA > 0 && trackB === 0) {
        return -1;
    } else if (trackA === 0 && trackB > 0) {
        return 1;
    }

    const titleA = (ma && ma.title) ? ma.title : (a.split(/[\\/]/).pop() || '');
    const titleB = (mb && mb.title) ? mb.title : (b.split(/[\\/]/).pop() || '');
    const cmpTitle = titleA.localeCompare(titleB, 'ja', { numeric: true, sensitivity: 'base' });
    if (cmpTitle !== 0) return cmpTitle;

    return a.localeCompare(b, 'ja', { numeric: true });
}

function applySortToSongs(songs, currentSortMode, metadataCache = {}, currentViewedPlaylistId = 'all') {
    if (currentViewedPlaylistId !== 'all' || currentSortMode === 'none') {
        return [...songs];
    }
    if (currentSortMode === 'track') {
        return [...songs].sort((a, b) => compareSongsByTrack(a, b, metadataCache));
    }
    return [...songs].sort((a, b) => {
        let va = '', vb = '';
        const ma = metadataCache[a], mb = metadataCache[b];
        const fileA = a.split(/[\\/]/).pop() || '';
        const fileB = b.split(/[\\/]/).pop() || '';

        if (currentSortMode === 'title') {
            va = (ma && ma.title) ? ma.title : fileA;
            vb = (mb && mb.title) ? mb.title : fileB;
        } else if (currentSortMode === 'artist') {
            va = (ma && ma.artist) ? ma.artist : '';
            vb = (mb && mb.artist) ? mb.artist : '';
            // アーティスト名が同じ、または未設定の場合は曲名でソート
            if (va === vb) {
                va = (ma && ma.title) ? ma.title : fileA;
                vb = (mb && mb.title) ? mb.title : fileB;
            }
        } else if (currentSortMode === 'filename') {
            va = fileA;
            vb = fileB;
        }

        const cmp = va.localeCompare(vb, 'ja', { numeric: true, sensitivity: 'base' });
        if (cmp !== 0) return cmp;
        return a.localeCompare(b, 'ja', { numeric: true });
    });
}

module.exports = {
    SORT_MODES,
    getTrackNumber,
    getDiskNumber,
    getAlbumName,
    compareSongsByTrack,
    applySortToSongs
};
