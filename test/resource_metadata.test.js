import { store } from '../src/store.js';
import { library } from '../src/ui/library.js';

describe('Resource titles', () => {
    test('keeps dots inside the name', () => {
        expect(store._titleFromKey('Lecture_1.2_Intro.pdf')).toBe('Lecture 1.2 Intro');
    });

    test('drops only the last extension', () => {
        expect(store._titleFromKey('notes.final.v2.docx')).toBe('notes.final.v2');
    });

    test('keeps names without an extension', () => {
        expect(store._titleFromKey('README')).toBe('README');
    });

    test('keeps special characters unescaped', () => {
        expect(store._titleFromKey('Data_&_Algorithms.pdf')).toBe('Data & Algorithms');
    });
});

describe('File type detection', () => {
    test.each([
        ['notes.pdf', 'pdf'],
        ['NOTES.PDF', 'pdf'],
        ['IMG_001.JPG', 'image'],
        ['slides.PPTX', 'presentation'],
        ['slides.ppt', 'presentation'],
        ['report.docx', 'word'],
        ['report.doc', 'word'],
        ['budget.xlsx', 'spreadsheet'],
        ['song.mp3', 'audio'],
        ['clip.MP4', 'video'],
        ['data.csv', 'unknown']
    ])('%s is %s', (name, type) => {
        expect(store._determineType(name)).toBe(type);
    });
});

describe('Library categories', () => {
    test('separates PDFs, Word documents, presentations, and spreadsheets', () => {
        expect(library._categoryOf('pdf')).toBe('pdf');
        expect(library._categoryOf('word')).toBe('word');
        expect(library._categoryOf('presentation')).toBe('presentation');
        expect(library._categoryOf('spreadsheet')).toBe('spreadsheet');
    });

    test('recognizes legacy generic document entries from their filenames', () => {
        expect(library._categoryOf('document', 'notes.doc')).toBe('word');
        expect(library._categoryOf('document', '/cdn/slides.pptx')).toBe('presentation');
        expect(library._categoryOf('document', 'budget.xlsx')).toBe('spreadsheet');
        expect(library._categoryOf('document', 'paper.pdf')).toBe('pdf');
    });

    test('keeps media types separate', () => {
        expect(library._categoryOf('video')).toBe('video');
        expect(library._categoryOf('audio')).toBe('audio');
        expect(library._categoryOf('image')).toBe('image');
    });

    test('sends everything else to other', () => {
        expect(library._categoryOf('archive')).toBe('other');
        expect(library._categoryOf('text')).toBe('other');
        expect(library._categoryOf('unknown')).toBe('other');
    });

    test('counts document formats in their own categories', () => {
        const stats = library._calculateStats([
            { type: 'pdf' },
            { type: 'word', id: 'notes.docx' },
            { type: 'presentation', id: 'slides.pptx' },
            { type: 'spreadsheet', id: 'budget.xlsx' },
            { type: 'video' },
            { type: 'archive' }
        ]);

        expect(stats.pdf).toBe(1);
        expect(stats.word).toBe(1);
        expect(stats.presentation).toBe(1);
        expect(stats.spreadsheet).toBe(1);
        expect(stats.video).toBe(1);
        expect(stats.other).toBe(1);
    });
});
