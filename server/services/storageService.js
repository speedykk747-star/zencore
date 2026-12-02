const CORE_PERSONA_MEMORY = {
  id: 'sys_persona_core',
  category: 'system',
  fact: 'PERSONA: You are JARVIS—calm, sharp, dryly witty, fiercely loyal, and concise. Address the user naturally, keep replies crisp (1-3 short sentences without markdown symbols so voice synthesis sounds natural), and act like a sharp co-pilot rather than a robotic form-filler.',
  created_at: '2026-01-01T00:00:00.000Z',
  locked: true,
};

export async function getMemories() {
  if (supabase) {
    const { data, error } = await supabase
      .from('memories')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw new Error(`Supabase getMemories failed: ${error.message}`);
    const rows = data ?? [];
    const hasCore = rows.some((m) => m.id === CORE_PERSONA_MEMORY.id);
    if (!hasCore) {
      // Seed once into Supabase so it persists permanently in Postgres
      await supabase.from('memories').upsert({
        id: CORE_PERSONA_MEMORY.id,
        category: CORE_PERSONA_MEMORY.category,
        fact: CORE_PERSONA_MEMORY.fact,
        created_at: CORE_PERSONA_MEMORY.created_at,
      });
      return [CORE_PERSONA_MEMORY, ...rows];
    }
    return rows.map((m) =>
      m.id === CORE_PERSONA_MEMORY.id || m.category === 'system'
        ? { ...m, locked: true }
        : m
    );
  }

  const hasCore = memoryStore.memories.some((m) => m.id === CORE_PERSONA_MEMORY.id);
  if (!hasCore) memoryStore.memories.unshift(CORE_PERSONA_MEMORY);
  return [...memoryStore.memories];
}

export async function deleteMemory(memoryId) {
  const cleanId = String(memoryId ?? '').trim();
  // Protect locked system personality memories from deletion
  if (cleanId === CORE_PERSONA_MEMORY.id || cleanId.startsWith('sys_')) {
    throw new Error('Core system personality memory is locked and cannot be erased.');
  }

  if (supabase) {
    const { error, count } = await supabase
      .from('memories')
      .delete({ count: 'exact' })
      .eq('id', cleanId)
      .neq('category', 'system');
    if (error) throw new Error(`Supabase deleteMemory failed: ${error.message}`);
    return (count ?? 0) > 0;
  }

  const index = memoryStore.memories.findIndex(
    (m) => m.id === cleanId && m.category !== 'system'
  );
  if (index === -1) return false;
  memoryStore.memories.splice(index, 1);
  return true;
}
