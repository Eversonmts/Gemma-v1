export interface ParsedBrazilianAddress {
  nome: string;
  telefone: string; // apenas dígitos
  endereco: string; // Rua / Av. / Logradouro
  numero: string;
  bairro: string;
  cidade: string;
  hasAnyField: boolean;
  hasAddressField: boolean;
}

const KNOWN_CITY_ENTRIES: Array<{ canonical: string; aliases: string[] }> = [
  {
    canonical: 'São José dos Pinhais',
    aliases: ['sao jose dos pinhais', 'sjp'],
  },
  {
    canonical: 'Campina Grande do Sul',
    aliases: ['campina grande do sul'],
  },
  {
    canonical: 'Almirante Tamandaré',
    aliases: ['almirante tamandare'],
  },
  {
    canonical: 'Fazenda Rio Grande',
    aliases: ['fazenda rio grande'],
  },
  {
    canonical: 'Quatro Barras',
    aliases: ['quatro barras'],
  },
  {
    canonical: 'Piraquara',
    aliases: ['piraquara'],
  },
  {
    canonical: 'Araucária',
    aliases: ['araucaria'],
  },
  {
    canonical: 'Curitiba',
    aliases: ['curitiba'],
  },
  {
    canonical: 'Colombo',
    aliases: ['colombo'],
  },
  {
    canonical: 'Pinhais',
    aliases: ['pinhais'],
  },
];

// Flatten sorted by descending alias length so longer names win over substrings
const SORTED_CITY_ALIASES: Array<{ canonical: string; alias: string }> = KNOWN_CITY_ENTRIES.flatMap(
  (entry) => entry.aliases.map((alias) => ({ canonical: entry.canonical, alias }))
).sort((a, b) => b.alias.length - a.alias.length);

const STREET_PREFIX_RE =
  /^(?:rua|r\.?|av\.?|avenida|travessa|tv\.?|tr\.?|estrada|est\.?|alameda|al\.?|rodovia|rod\.?|servid[ãa]o|viela|pra[çc]a|p[çc]\.?|largo)\b/i;

const BAIRRO_HINT_RE =
  /\b(?:bairro|br\.?|jardim|jd\.?|vila|vl\.?|centro|alto|parque|pq\.?|conjunto|conj\.?|residencial|loteamento|balne[áa]rio|sitio|s[íi]tio|boqueir[ãa]o)\b/i;

const CEP_RE = /\b(?:cep\s*[:\-]?\s*)?\d{5}[-\s]?\d{3}\b/gi;
const PHONE_RE = /(?:\+?55\s*)?(?:\(\s*\d{2}\s*\)\s*|\b\d{2}\s+)(?:9\s*)?\d{4,5}[-\s]?\d{4}\b|\b9\d{4}[-\s]?\d{4}\b/g;

function normalizeKey(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanAddressField(value: string): string {
  return String(value || '')
    .replace(/[*_`~]/g, '')
    .replace(/^[\s,;:\-–—/|•]+/, '')
    .replace(/[\s,;:\-–—/|•]+$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildAccentInsensitivePattern(asciiLower: string): string {
  const charMap: Record<string, string> = {
    a: '[aáàãâä]',
    e: '[eéèêë]',
    i: '[iíìîï]',
    o: '[oóòõôö]',
    u: '[uúùûü]',
    c: '[cç]',
  };
  return asciiLower
    .split('')
    .map((ch) => {
      if (ch === ' ') return '\\s+';
      return charMap[ch] || escapeRegExp(ch);
    })
    .join('');
}

export function standardizeKnownCity(rawCity: string): string | null {
  const norm = normalizeKey(rawCity);
  if (!norm) return null;
  for (const item of SORTED_CITY_ALIASES) {
    if (norm === item.alias) {
      return item.canonical;
    }
  }
  return null;
}

function extractAndRemoveCity(text: string): { city: string; rest: string } {
  for (const item of SORTED_CITY_ALIASES) {
    const pattern = new RegExp(
      `(^|[\\s,;:\\-–—/|])${buildAccentInsensitivePattern(item.alias)}(?=$|[\\s,;:\\-–—/|.]|\\s*pr\\b)`,
      'i'
    );
    const match = pattern.exec(text);
    if (match) {
      const matchStart = match.index + match[1].length;
      const matchEnd = match.index + match[0].length;
      const rest = `${text.slice(0, matchStart)} , ${text.slice(matchEnd)}`;
      return { city: item.canonical, rest };
    }
  }
  return { city: '', rest: text };
}

function extractAndRemoveNumber(text: string): { numero: string; rest: string } {
  // 1. Explicit label inside free text: "nº 120", "n° 120", "num 120", "num. 120", "número 120"
  const explicitRe =
    /(^|[\s,;:\-–—/|])(?:n[úu]mero|n[º°]\.?|num\.?|n\.?)\s*[:\-]?\s*(\d{1,5}(?:\s*[a-zA-Z])?)(?=$|[\s,;:\-–—/|])/i;
  const expMatch = explicitRe.exec(text);
  if (expMatch) {
    const matchStart = expMatch.index + expMatch[1].length;
    const matchEnd = expMatch.index + expMatch[0].length;
    const numClean = expMatch[2].replace(/\s+/g, '').toUpperCase();
    const rest = `${text.slice(0, matchStart)} , ${text.slice(matchEnd)}`;
    return { numero: numClean, rest };
  }

  // 2. Number after a comma: "Rua das Flores, 120 - Centro" (1 to 5 digits, ignoring CEP/phones)
  const commaNumRe = /,\s*(\d{1,5}[a-zA-Z]?)(?=\s*(?:[,;\-–—/|]|$))/;
  const commaMatch = commaNumRe.exec(text);
  if (commaMatch) {
    const rest = `${text.slice(0, commaMatch.index)} , ${text.slice(
      commaMatch.index + commaMatch[0].length
    )}`;
    return { numero: commaMatch[1].toUpperCase(), rest };
  }

  // 3. Number right after a street name: "Rua das Flores 120 - Centro" or "Av Brasil 1450, Centro"
  const afterStreetRe =
    /((?:rua|r\.?|av\.?|avenida|travessa|tv\.?|tr\.?|estrada|est\.?|alameda|al\.?|rodovia|rod\.?|servid[ãa]o|viela|pra[çc]a|p[çc]\.?|largo)\s+[^,;\-–—/|\n]*?)\s+(\d{1,5}[a-zA-Z]?)(?=\s*(?:[,;\-–—/|]|$))/i;
  const streetMatch = afterStreetRe.exec(text);
  if (streetMatch) {
    const streetPrefix = streetMatch[1];
    // Avoid picking street names like "Rua 15" when there's nothing before the number
    if (streetPrefix.trim().length > 0) {
      const rest = `${text.slice(0, streetMatch.index)}${streetPrefix} , ${text.slice(
        streetMatch.index + streetMatch[0].length
      )}`;
      return { numero: streetMatch[2].toUpperCase(), rest };
    }
  }

  // 4. Number separated by dash/space right after text (e.g. "XV de Novembro 123 - Centro")
  const generalTokenRe =
    /^([^,;\-–—/|]+?)\s+(\d{1,5}[a-zA-Z]?)(?=\s*(?:[,;\-–—/|]|$))/;
  const genMatch = generalTokenRe.exec(text.trim());
  if (genMatch && genMatch[1].trim().length >= 3) {
    const trimmed = text.trim();
    const rest = `${genMatch[1]} , ${trimmed.slice(genMatch[0].length)}`;
    return { numero: genMatch[2].toUpperCase(), rest };
  }

  return { numero: '', rest: text };
}

function stripLeadingBairroLabel(segment: string): string {
  const cleaned = cleanAddressField(segment);
  if (/^bairro\s+alto$/i.test(cleaned)) return cleaned;
  return cleanAddressField(cleaned.replace(/^(?:bairro\s*[:\-]|br\.?\s*[:\-]?|bairro\s+(?!alto\b))/i, ''));
}

function stripTrailingState(text: string): string {
  return text.replace(/(?:[\s,\-–—/|]+)(?:pr|paran[áa])\s*$/i, '').trim();
}

function parseLooseAddressFragment(
  raw: string,
  existing: { endereco: string; numero: string; bairro: string; cidade: string; telefone: string }
): { endereco: string; numero: string; bairro: string; cidade: string; telefone: string } {
  let working = raw
    .replace(/[*_`~]/g, '')
    .replace(/^[\p{Emoji_Presentation}\p{Extended_Pictographic}\u200d\ufe0f•\s]+/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

  let { endereco, numero, bairro, cidade, telefone } = existing;

  // Remove CEP before looking for numbers
  working = working.replace(CEP_RE, ' , ');

  // Extract phone if not already found, and remove it from address string
  const phoneMatches = working.match(PHONE_RE);
  if (phoneMatches && phoneMatches.length > 0) {
    if (!telefone) {
      telefone = phoneMatches[0].replace(/\D/g, '');
    }
    working = working.replace(PHONE_RE, ' , ');
  }

  working = stripTrailingState(working);

  // 1. Extract known City (always remove it so it doesn't pollute bairro/street)
  if (!cidade) {
    const cityRes = extractAndRemoveCity(working);
    if (cityRes.city) {
      cidade = cityRes.city;
      working = stripTrailingState(cityRes.rest);
    }
  } else {
    // Still strip duplicate city text from remaining fragment
    const cityRes = extractAndRemoveCity(working);
    if (cityRes.city) {
      working = stripTrailingState(cityRes.rest);
    }
  }

  // 2. Extract Number (1-5 digits, ignoring CEP/phones already stripped)
  if (!numero) {
    const numRes = extractAndRemoveNumber(working);
    if (numRes.numero) {
      numero = numRes.numero;
      working = numRes.rest;
    }
  }

  // 3. Split remaining text by comma, dash, or slash into clean parts
  const parts = working
    .split(/\s*(?:,|\/|\s+[-–—]\s+|[-–—])\s*/)
    .map((p) => cleanAddressField(p))
    .filter((p) => {
      if (!p) return false;
      if (/^(?:pr|paran[áa]|cep)$/i.test(p)) return false;
      if (/^(?:n[º°]?\.?|num\.?)$/i.test(p)) return false;
      // Ignore pure 8-digit leftovers
      if (/^\d{8}$/.test(p.replace(/\D/g, '')) && p.replace(/\D/g, '').length === p.replace(/[\s-]/g, '').length) {
        return false;
      }
      return true;
    });

  if (parts.length > 0) {
    // Pick street part: prefer explicit street prefix, otherwise first segment
    let streetIdx = -1;
    if (!endereco) {
      streetIdx = parts.findIndex((p) => STREET_PREFIX_RE.test(p));
      if (streetIdx === -1) streetIdx = 0;
      endereco = cleanAddressField(parts[streetIdx]);
    } else {
      // If endereco was provided directly, try to skip matching part when searching for bairro
      const addrNorm = normalizeKey(endereco);
      streetIdx = parts.findIndex((p) => normalizeKey(p) === addrNorm);
    }

    // Pick bairro part from remaining segments
    if (!bairro) {
      const remaining = parts.filter((_, idx) => idx !== streetIdx);
      if (remaining.length > 0) {
        const hinted = remaining.find((p) => BAIRRO_HINT_RE.test(p));
        bairro = stripLeadingBairroLabel(hinted || remaining[0]);
      }
    }
  }

  return {
    endereco: cleanAddressField(endereco),
    numero: cleanAddressField(numero),
    bairro: stripLeadingBairroLabel(bairro),
    cidade: cleanAddressField(standardizeKnownCity(cidade) || cidade),
    telefone: telefone.replace(/\D/g, ''),
  };
}

/**
 * Parses Brazilian client & address text (labeled WhatsApp messages or loose single-line text)
 * into clean separated fields: nome, telefone (digits only), endereco (Rua), numero, bairro, cidade.
 */
export function parseEnderecoBrasileiro(texto: string): ParsedBrazilianAddress {
  const raw = String(texto || '').trim();
  if (!raw) {
    return {
      nome: '',
      telefone: '',
      endereco: '',
      numero: '',
      bairro: '',
      cidade: '',
      hasAnyField: false,
      hasAddressField: false,
    };
  }

  // Split by newlines/pipes/semicolons and also split before inline labeled fields (e.g. " - Bairro: Centro, Cidade: SJP")
  const rawLines = raw
    .replace(/\r\n/g, '\n')
    .replace(
      /(?:\s+[-–—]\s+|,\s+)(?=(?:nome\s*completo|nome|cliente|telefone|whatsapp|whats|celular|cel|fone|tel|endere[çc]o|end\.?|logradouro|avenida|av\.?|rua|n[úu]mero|numero|num\.?|n[º°]\.?|n|bairro|br\.?|cidade|munic[íi]pio|municipio|mun\.?)\s*(?::|\s+\d))/gi,
      '\n'
    )
    .split(/\n+|\s*\|\s*|\s*;\s*/)
    .map((l) => l.trim())
    .filter(Boolean);

  let nome = '';
  let telefone = '';
  let endereco = '';
  let numero = '';
  let bairro = '';
  let cidade = '';
  let sawAnyLabel = false;
  const unlabeledFragments: string[] = [];

  for (const line of rawLines) {
    const cleaned = line
      .replace(/[*_`~]/g, '')
      .replace(/^[\p{Emoji_Presentation}\p{Extended_Pictographic}\u200d\ufe0f•\-–—\s]+/gu, '')
      .trim();
    if (!cleaned) continue;

    // Match explicit labels, including "Nº 120" without colon or "Rua: X" / "N: 120" with colon
    const labelMatch =
      /^(nome\s*completo|nome|cliente|telefone|whatsapp|whats|celular|cel|fone|tel|endere[çc]o|end\.?|logradouro|avenida|av\.?|rua|n[úu]mero|numero|num\.?|n[º°]\.?|n|bairro|br\.?|cidade|munic[íi]pio|municipio|mun\.?)\s*(?::|\s+(?=\d))/i.exec(
        cleaned
      );

    if (labelMatch) {
      const hasColon = cleaned.slice(labelMatch[1].length).trimStart().startsWith(':');
      const rawKey = normalizeKey(labelMatch[1].replace(/\.$/, ''));
      const val = cleanAddressField(
        cleaned.slice(labelMatch[0].length).replace(/^:\s*/, '')
      );

      // Only treat "rua", "av", "avenida", "n" as labels if followed by ":" (or "nº"/"n°"/"num" with number)
      const isStrictColonKey =
        rawKey === 'rua' || rawKey === 'av' || rawKey === 'avenida' || rawKey === 'n';
      const isNumeroSymbol =
        rawKey === 'nº' ||
        rawKey === 'n°' ||
        rawKey === 'num' ||
        rawKey === 'numero' ||
        (rawKey === 'n' && hasColon);

      if (hasColon || isNumeroSymbol) {
        if (!val) continue;
        sawAnyLabel = true;

        if (rawKey === 'nome' || rawKey === 'nome completo' || rawKey === 'cliente') {
          nome = val;
        } else if (
          rawKey === 'telefone' ||
          rawKey === 'whatsapp' ||
          rawKey === 'whats' ||
          rawKey === 'celular' ||
          rawKey === 'cel' ||
          rawKey === 'fone' ||
          rawKey === 'tel'
        ) {
          telefone = val.replace(/\D/g, '');
        } else if (
          rawKey === 'endereco' ||
          rawKey === 'end' ||
          rawKey === 'logradouro' ||
          rawKey === 'rua'
        ) {
          // If the value after "Endereço:" still contains number/bairro/city, parse loosely!
          const sub = parseLooseAddressFragment(val, {
            endereco: '',
            numero,
            bairro,
            cidade,
            telefone,
          });
          endereco = sub.endereco || val;
          if (!numero && sub.numero) numero = sub.numero;
          if (!bairro && sub.bairro) bairro = sub.bairro;
          if (!cidade && sub.cidade) cidade = sub.cidade;
          if (!telefone && sub.telefone) telefone = sub.telefone;
        } else if (rawKey === 'av' || rawKey === 'avenida') {
          const prefixed = /^(?:av\.?|avenida)\b/i.test(val) ? val : `Av. ${val}`;
          const sub = parseLooseAddressFragment(prefixed, {
            endereco: '',
            numero,
            bairro,
            cidade,
            telefone,
          });
          endereco = sub.endereco || prefixed;
          if (!numero && sub.numero) numero = sub.numero;
          if (!bairro && sub.bairro) bairro = sub.bairro;
          if (!cidade && sub.cidade) cidade = sub.cidade;
        } else if (isNumeroSymbol) {
          const numMatch = val.match(/^(\d{1,5}[a-zA-Z]?)(.*)$/);
          if (numMatch) {
            numero = numMatch[1].toUpperCase();
            const tail = cleanAddressField(numMatch[2] || '');
            if (tail) {
              unlabeledFragments.push(tail);
            }
          } else {
            numero = val;
          }
        } else if (rawKey === 'bairro' || rawKey === 'br') {
          // Check if user wrote "Bairro: Centro - Pinhais"
          const cityRes = extractAndRemoveCity(val);
          if (cityRes.city && !cidade) {
            cidade = cityRes.city;
            bairro = stripLeadingBairroLabel(cityRes.rest);
          } else {
            bairro = stripLeadingBairroLabel(val);
          }
        } else if (
          rawKey === 'cidade' ||
          rawKey === 'municipio' ||
          rawKey === 'mun'
        ) {
          const cleanCity = stripTrailingState(val);
          cidade = standardizeKnownCity(cleanCity) || cleanAddressField(cleanCity);
        }
        continue;
      }

      if (!isStrictColonKey) {
        unlabeledFragments.push(cleaned);
        continue;
      }
    }

    // Ignore clearly non-address order lines when parsing mixed WhatsApp summaries
    if (
      sawAnyLabel &&
      /^(?:produto|item|kit|pedido|qtd|qtde|quantidade|valor|subtotal|total|taxa|frete|pagamento|pgto|forma|entrega|previs[ãa]o|hor[áa]rio|data|observa|obs)\b/i.test(
        cleaned
      )
    ) {
      continue;
    }

    unlabeledFragments.push(cleaned);
  }

  // Run loose parser on unlabeled fragments (or the entire raw string if nothing was labeled)
  if (!sawAnyLabel) {
    const loose = parseLooseAddressFragment(raw, {
      endereco,
      numero,
      bairro,
      cidade,
      telefone,
    });
    endereco = loose.endereco;
    numero = loose.numero;
    bairro = loose.bairro;
    cidade = loose.cidade;
    telefone = loose.telefone;
  } else if (unlabeledFragments.length > 0) {
    const mergedLoose = unlabeledFragments.join(' , ');
    const loose = parseLooseAddressFragment(mergedLoose, {
      endereco,
      numero,
      bairro,
      cidade,
      telefone,
    });
    if (!endereco && loose.endereco) endereco = loose.endereco;
    if (!numero && loose.numero) numero = loose.numero;
    if (!bairro && loose.bairro) bairro = loose.bairro;
    if (!cidade && loose.cidade) cidade = loose.cidade;
    if (!telefone && loose.telefone) telefone = loose.telefone;
  }

  const finalNome = cleanAddressField(nome);
  const finalTelefone = telefone.replace(/\D/g, '');
  const finalEndereco = cleanAddressField(endereco);
  const finalNumero = cleanAddressField(numero);
  const finalBairro = stripLeadingBairroLabel(bairro);
  const finalCidade = cleanAddressField(standardizeKnownCity(cidade) || cidade);

  const hasAddressField = Boolean(
    finalEndereco || finalNumero || finalBairro || finalCidade
  );
  const hasAnyField = Boolean(finalNome || finalTelefone || hasAddressField);

  return {
    nome: finalNome,
    telefone: finalTelefone,
    endereco: finalEndereco,
    numero: finalNumero,
    bairro: finalBairro,
    cidade: finalCidade,
    hasAnyField,
    hasAddressField,
  };
}
