// Notion property names are user-defined. Read all columns in export order,
// including quoted commas, doubled quotes and newlines inside a property value.
export function* notionCsv(text, path) {
    const cell = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|\r|\n|$)/y;
    let fields = [];
    let width;
    for (let offset = 0; offset < text.length || fields.length; ) {
        cell.lastIndex = offset;
        const match = cell.exec(text);
        if (!match) throw Error(`NOTION_INVALID: malformed CSV in ${path}`);
        offset = cell.lastIndex;
        fields.push(match[1] === undefined ? match[2] : match[1].replaceAll('""', '"'));
        if (match[3] === ',') continue;
        width ??= fields.length;
        if (fields.length !== width) throw Error(`NOTION_INVALID: CSV column count changed in ${path}`);
        yield fields;
        fields = [];
    }
}
