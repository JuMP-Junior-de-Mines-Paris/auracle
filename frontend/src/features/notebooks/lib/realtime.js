/**
 * Ouvre un canal Realtime neuf.
 *
 * supabase.channel(sujet) RENVOIE le canal existant s'il y en a déjà un
 * pour ce sujet — y compris un canal en train de se fermer (il ne quitte la
 * liste qu'à l'accusé de départ du serveur). S'abonner à celui-là ne fait
 * rien, puis il se ferme : la nouvelle instance devient sourde. Ça arrive
 * au double montage du mode strict, ou en revenant vite sur une page.
 * On attend donc que l'ancien ait disparu avant d'en créer un.
 */
export async function ouvrirCanal(supabase, sujet, options) {
  const nom = `realtime:${sujet}`
  for (let essai = 0; essai < 20; essai++) {
    const ancien = supabase.getChannels?.()?.find(c => c.topic === nom)
    if (!ancien) break
    await supabase.removeChannel(ancien)
    if (supabase.getChannels?.()?.includes(ancien)) await new Promise(r => setTimeout(r, 50))
  }
  return supabase.channel(sujet, options)
}
