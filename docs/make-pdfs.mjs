#!/usr/bin/env node
// Makes the PDF files of this folder again, each from the Markdown file of the same name.
//
//   npm install           md-to-pdf is one of the development dependencies
//   npm run docs:pdf
//
// It uses the Chrome or Edge that is installed (CSENTRY_BROWSER names another one).

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { mdToPdf } from 'md-to-pdf';
import { findBrowser } from '../wasm-engine/tests/support/browser.mjs';

const docs = import.meta.dirname;
const root = path.dirname(docs);

// A PDF is read away from the repository, where a link to a file beside it leads nowhere. The links to
// files of the repository become links to the same files on GitHub.
const REPOSITORY = 'https://github.com/gregvolny/CSEntryWeb_KMP/blob/main/';

function withFullLinks(markdown, name) {
    return markdown.replace(/\]\((?!#|[a-z]+:)([^)#\s]+)(#[^)\s]*)?\)/g, (_, target, anchor = '') => {
        const file = path.resolve(docs, target);
        if (!existsSync(file)) throw new Error(`docs/${name}.md has a link to ${target}, which does not exist.`);
        return `](${REPOSITORY}${path.relative(root, file).replaceAll('\\', '/')}${anchor})`;
    });
}

const names = readdirSync(docs)
    .filter(file => file.endsWith('.pdf') && existsSync(path.join(docs, file.replace(/\.pdf$/, '.md'))))
    .map(file => file.replace(/\.pdf$/, ''));

const browser = findBrowser();

for (const name of names) {
    const markdown = readFileSync(path.join(docs, `${name}.md`), 'utf8');

    await mdToPdf({ content: withFullLinks(markdown, name) }, {
        dest: path.join(docs, `${name}.pdf`),
        document_title: markdown.match(/^# (.+)$/m)?.[1] ?? name,
        launch_options: browser ? { executablePath: browser } : {},
    });
    console.log(`docs/${name}.pdf`);
}
