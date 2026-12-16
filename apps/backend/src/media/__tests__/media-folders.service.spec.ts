import { MediaService } from '../media.service';

/**
 * Folder ops against an in-memory Prisma double. Pins: built-in
 * roots always listed, empty custom folders survive, rename/move
 * are logical (folder column only — url untouched), guards on
 * builtin/empty/non-empty, upload-into-folder licence check.
 */
function makeService(opts: { foldersOpen?: boolean } = {}) {
  const mediaRows: any[] = [
    { id: 'm1', folder: 'products', url: '/api/files?key=a.jpg' },
    { id: 'm2', folder: 'products/sale', url: '/uploads/b.jpg' },
    { id: 'm3', folder: '', url: '/uploads/c.jpg' },
  ];
  const folderRows: any[] = [{ id: 'f1', path: 'empty-custom' }];
  const match = (row: any, where: any): boolean => {
    if (!where) return true;
    if (where.OR) return where.OR.some((w: any) => match(row, w));
    if (where.folder !== undefined) {
      return typeof where.folder === 'string'
        ? row.folder === where.folder
        : row.folder.startsWith(where.folder.startsWith);
    }
    if (where.path !== undefined) {
      return typeof where.path === 'string'
        ? row.path === where.path
        : row.path.startsWith(where.path.startsWith);
    }
    if (where.id !== undefined) return row.id === where.id;
    return true;
  };
  const prisma: any = {
    media: {
      findMany: jest.fn(async ({ where, distinct }: any = {}) => {
        let rows = mediaRows.filter((r) => match(r, where));
        if (distinct) {
          const seen = new Set<string>();
          rows = rows.filter((r) =>
            seen.has(r.folder) ? false : (seen.add(r.folder), true),
          );
        }
        return rows;
      }),
      findFirst: jest.fn(async ({ where }: any) =>
        mediaRows.find((r) => match(r, where)) ?? null,
      ),
      findUnique: jest.fn(async ({ where }: any) =>
        mediaRows.find((r) => r.id === where.id) ?? null,
      ),
      update: jest.fn(async ({ where, data }: any) => {
        const row = mediaRows.find((r) => r.id === where.id);
        Object.assign(row, data);
        return row;
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        mediaRows.filter((r) => match(r, where)).forEach((r) => Object.assign(r, data));
        return { count: 1 };
      }),
    },
    mediaFolder: {
      findMany: jest.fn(async ({ where }: any = {}) =>
        folderRows.filter((r) => match(r, where)),
      ),
      findFirst: jest.fn(async ({ where }: any) =>
        folderRows.find((r) => match(r, where)) ?? null,
      ),
      upsert: jest.fn(async ({ where, create }: any) => {
        if (!folderRows.some((r) => r.path === where.path)) {
          folderRows.push({ id: `f${folderRows.length + 1}`, ...create });
        }
        return create;
      }),
      delete: jest.fn(async ({ where }: any) => {
        const i = folderRows.findIndex((r) => r.id === where.id);
        return folderRows.splice(i, 1)[0];
      }),
    },
  };
  const featureFlags: any = {
    canUse: jest.fn(() => opts.foldersOpen ?? true),
  };
  const svc = new MediaService(prisma, {} as any, {} as any, featureFlags);
  return { svc, mediaRows, folderRows };
}

describe('MediaService folders', () => {
  it('lists built-in roots + empty custom + counts', async () => {
    const { svc } = makeService();
    const { folders, rootFileCount } = await svc.listFolders();
    const paths = folders.map((f) => f.path);
    expect(paths).toEqual(
      expect.arrayContaining(['products', 'branding', 'inbox', 'empty-custom', 'products/sale']),
    );
    expect(folders.find((f) => f.path === 'products')).toMatchObject({
      builtin: true,
      fileCount: 1,
      totalCount: 2,
    });
    expect(rootFileCount).toBe(1);
  });

  it('create/rename/delete with guards; move is logical', async () => {
    const { svc, mediaRows } = makeService();
    await expect(svc.createFolder('products')).rejects.toThrow(/already exists/);
    await expect(svc.createFolder('a/b/c/d/e/f')).rejects.toThrow(/too deep/);
    await svc.createFolder('campaigns/eid');
    await expect(svc.deleteFolder('products')).rejects.toThrow(/category/);
    await expect(svc.deleteFolder('products/sale')).rejects.toThrow(/not empty/);

    const urlBefore = mediaRows[1].url;
    await svc.renameFolder('products/sale', 'products/eid-sale');
    expect(mediaRows[1].folder).toBe('products/eid-sale');
    expect(mediaRows[1].url).toBe(urlBefore); // URL stability

    const moved = await svc.moveMedia('m3', 'branding');
    expect(moved.folder).toBe('branding');
    expect(moved.url).toBe('/uploads/c.jpg');
    await expect(svc.moveMedia('nope', 'branding')).rejects.toThrow(/not found/i);
  });

  it('upload-into-folder licence check (micro closed = 403)', async () => {
    const { svc } = makeService({ foldersOpen: false });
    const file: any = {
      buffer: Buffer.from([0xff, 0xd8, 0xff]),
      mimetype: 'image/jpeg',
      size: 3,
      originalname: 'x.jpg',
    };
    await expect(
      svc.ingestFromMulter(file, { folder: 'products' }),
    ).rejects.toThrow(/admin_media_folders/);
  });
});
