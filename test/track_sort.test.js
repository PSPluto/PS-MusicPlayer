const assert = require('assert');
const { getTrackNumber, getDiskNumber, getAlbumName, compareSongsByTrack, applySortToSongs } = require('../src/song-sorter');

function createComparer(metadataCache) {
    return (a, b) => compareSongsByTrack(a, b, metadataCache);
}

// 1. Basic track number sorting
{
    const cache = {
        'song3.mp3': { title: 'C', album: 'Album 1', trackNumber: 3, diskNumber: 1 },
        'song1.mp3': { title: 'A', album: 'Album 1', trackNumber: 1, diskNumber: 1 },
        'song2.mp3': { title: 'B', album: 'Album 1', trackNumber: 2, diskNumber: 1 }
    };
    const list = ['song3.mp3', 'song1.mp3', 'song2.mp3'];
    list.sort(createComparer(cache));
    assert.deepStrictEqual(list, ['song1.mp3', 'song2.mp3', 'song3.mp3'], 'Track number sorting failed');
}

// 2. Multi-disc sorting
{
    const cache = {
        'd2_s1.mp3': { title: 'D2-1', album: 'Album 1', trackNumber: 1, diskNumber: 2 },
        'd1_s2.mp3': { title: 'D1-2', album: 'Album 1', trackNumber: 2, diskNumber: 1 },
        'd1_s1.mp3': { title: 'D1-1', album: 'Album 1', trackNumber: 1, diskNumber: 1 }
    };
    const list = ['d2_s1.mp3', 'd1_s2.mp3', 'd1_s1.mp3'];
    list.sort(createComparer(cache));
    assert.deepStrictEqual(list, ['d1_s1.mp3', 'd1_s2.mp3', 'd2_s1.mp3'], 'Multi-disc sorting failed');
}

// 3. Filename fallback track number
{
    const cache = {
        'C:/Music/03 - Track Three.mp3': {},
        'C:/Music/01 - Track One.mp3': {},
        'C:/Music/02 - Track Two.mp3': {}
    };
    const list = ['C:/Music/03 - Track Three.mp3', 'C:/Music/01 - Track One.mp3', 'C:/Music/02 - Track Two.mp3'];
    list.sort(createComparer(cache));
    assert.deepStrictEqual(list, [
        'C:/Music/01 - Track One.mp3',
        'C:/Music/02 - Track Two.mp3',
        'C:/Music/03 - Track Three.mp3'
    ], 'Filename fallback failed');
}

// 4. Missing track number goes to end
{
    const cache = {
        'notrack.mp3': { title: 'No Track', album: 'Album 1', trackNumber: 0 },
        'track1.mp3': { title: 'Track 1', album: 'Album 1', trackNumber: 1 }
    };
    const list = ['notrack.mp3', 'track1.mp3'];
    list.sort(createComparer(cache));
    assert.deepStrictEqual(list, ['track1.mp3', 'notrack.mp3'], 'Missing track to end failed');
}

// 5. Test applySortToSongs
{
    const cache = {
        'songB.mp3': { title: 'Beta', artist: 'Artist 1' },
        'songA.mp3': { title: 'Alpha', artist: 'Artist 2' }
    };
    const songs = ['songB.mp3', 'songA.mp3'];
    const sortedByTitle = applySortToSongs(songs, 'title', cache, 'all');
    assert.deepStrictEqual(sortedByTitle, ['songA.mp3', 'songB.mp3'], 'applySortToSongs by title failed');

    const unchanged = applySortToSongs(songs, 'title', cache, 'custom-list');
    assert.deepStrictEqual(unchanged, ['songB.mp3', 'songA.mp3'], 'applySortToSongs should ignore non-all view');
}

console.log('All track sort tests passed successfully!');
