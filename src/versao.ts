import pacote from '../package.json' with { type: 'json' };

/** Versão que a API mostra. Sobe a cada release (docs/changelog/README.md). */
export const versao: string = pacote.version;
