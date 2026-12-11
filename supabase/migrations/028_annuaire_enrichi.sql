-- supabase/migrations/028_annuaire_enrichi.sql
-- Un annuaire qu'on peut cibler, et exporter vers son IA.
--
-- Constat sur les 15 737 fiches réelles :
--   - aucune n'a d'e-mail ni de téléphone : tout passe par LinkedIn ;
--   - 6 325 libellés d'entreprise différents, dont « TotalEnergies »,
--     « TOTAL », « TOTALENERGIES SE », « TOTAL E&P »… : impossible de
--     cibler « les alumni de tel groupe » ;
--   - des promos 1920-1960, l'école elle-même, des « Self-employed » : une
--     bonne part de l'annuaire n'est pas prospectable.
--
-- Cette migration ajoute à chaque fiche :
--   groupe    l'entreprise normalisée (EDF R&D, EDF TRADING → EDF)
--   secteur   énergie, conseil, finance, public… (null si inconnu)
--   niveau    dirigeant, directeur, manager, expert — tiré du poste
-- et, calculés à la lecture : « prospectable » et « déjà client ».
--
-- La correspondance entreprise → groupe → secteur vit dans une table
-- (entreprise_groupes) : la corriger ne demande pas de migration, puis
-- reclasser_entreprises() repasse sur les fiches.

begin;

-- ─────────────────────────────────────────────────────────────────────
-- 1. Table de correspondance
--    Motif : expression régulière sur le nom MAJUSCULE et SANS ACCENTS.
--    Les motifs de groupe (priorité basse = d'abord) donnent groupe et
--    secteur ; les mots-clés (priorité 900) ne donnent que le secteur des
--    entreprises qu'aucun groupe n'a reconnues.
-- ─────────────────────────────────────────────────────────────────────

create table if not exists public.entreprise_groupes (
  id       serial  primary key,
  motif    text    not null,
  groupe   text,
  secteur  text    check (secteur in (
             'energie', 'industrie', 'aero_defense', 'transport', 'sante_chimie', 'finance',
             'conseil', 'numerique', 'construction', 'public', 'recherche', 'environnement',
             'conso', 'ecole', 'independant', 'sans_activite', 'autre')),
  priorite int     not null default 100,
  check (groupe is not null or secteur is not null)
);

alter table public.entreprise_groupes enable row level security;
drop policy if exists "entreprise_groupes: select" on public.entreprise_groupes;
create policy "entreprise_groupes: select" on public.entreprise_groupes for select to authenticated using (true);
drop policy if exists "entreprise_groupes: write" on public.entreprise_groupes;
create policy "entreprise_groupes: write" on public.entreprise_groupes for all to authenticated
  using (public.has_perm('contacts.merge')) with check (public.has_perm('contacts.merge'));

-- Rejouable : on repart de la liste de référence.
delete from public.entreprise_groupes;

insert into public.entreprise_groupes (motif, groupe, secteur, priorite) values
  -- L'école, les indépendants, les sans-activité : hors prospection.
  ('^MINES PARIS ALUMNI', 'Mines Paris Alumni', 'autre', 4),
  ('^(ECOLE (NATIONALE SUPERIEURE )?DES MINES DE PARIS|MINES PARIS|MINES PARISTECH|ENSMP)', 'Mines Paris (école)', 'ecole', 5),
  ('^(SELF.?EMPLOYED|FREELANCE|INDEPENDANT|INDEPENDENT|AUTO.?ENTREPRENEUR|CONSULTANT INDEPENDANT)', 'Indépendant', 'independant', 5),
  ('^(CAREER BREAK|RETRAITE|RETIRED|EN RECHERCHE|SANS EMPLOI|UNEMPLOYED|DISPONIBLE)', 'Sans activité', 'sans_activite', 5),
  ('^STEALTH', 'Startup (en sous-marin)', 'autre', 5),

  -- Énergie
  ('\mGRDF\M|GAZ RESEAU DISTRIBUTION FRANCE', 'GRDF', 'energie', 10),
  ('^(EDF|ELECTRICITE DE FRANCE)\M', 'EDF', 'energie', 20),
  ('^ENEDIS', 'Enedis', 'energie', 20),
  ('^(RTE|RESEAU DE TRANSPORT D.?ELECTRICITE)\M', 'RTE', 'energie', 20),
  ('^(FRAMATOME|AREVA NP)', 'Framatome', 'energie', 20),
  ('^(ORANO|AREVA)', 'Orano', 'energie', 30),
  ('^(TOTAL|TOTALENERGIES)\M', 'TotalEnergies', 'energie', 20),
  ('^(ENGIE|GDF ?SUEZ|GAZ DE FRANCE|STORENGY)', 'ENGIE', 'energie', 20),
  ('^(GRT ?GAZ|NATRAN)', 'NaTran (GRTgaz)', 'energie', 20),
  ('^ELENGY', 'Elengy', 'energie', 20),
  ('^DALKIA', 'Dalkia', 'energie', 20),
  ('^EDVANCE', 'Edvance', 'energie', 20),
  ('^TECHNICATOME', 'TechnicAtome', 'energie', 20),
  ('^WESTINGHOUSE', 'Westinghouse', 'energie', 20),
  ('^(SCHLUMBERGER|SLB)\M', 'SLB', 'energie', 20),
  ('^SHELL\M', 'Shell', 'energie', 20),
  ('^(ESSO|EXXON)', 'ExxonMobil', 'energie', 20),
  ('^PERENCO', 'Perenco', 'energie', 20),
  ('^MAUREL', 'Maurel & Prom', 'energie', 20),
  ('^TECHNIP ?ENERGIES', 'Technip Energies', 'energie', 20),
  ('^TECHNIPFMC', 'TechnipFMC', 'energie', 20),
  ('^SAIPEM', 'Saipem', 'energie', 20),
  ('^(GE VERNOVA|GE POWER)', 'GE Vernova', 'energie', 20),
  ('^SIEMENS ENERGY', 'Siemens Energy', 'energie', 15),
  ('^ARABELLE', 'Arabelle Solutions', 'energie', 20),
  ('^(IFP|INSTITUT FRANCAIS DU PETROLE)', 'IFP Énergies nouvelles', 'recherche', 20),
  ('^AXENS', 'Axens', 'energie', 20),
  ('^GTT\M|GAZ TRANSPORT ET TECHNIGAZ', 'GTT', 'energie', 20),
  ('^VOLTALIA', 'Voltalia', 'energie', 20),
  ('^NEOEN', 'Neoen', 'energie', 20),
  ('^AKUO', 'Akuo', 'energie', 20),
  ('^VALOREM', 'Valorem', 'energie', 20),
  ('^BAYWA', 'BayWa r.e.', 'energie', 20),
  ('^GAZELENERGIE', 'GazelEnergie', 'energie', 20),
  ('^OCTOPUS ENERGY', 'Octopus Energy', 'energie', 20),
  ('^ENERGY POOL', 'Energy Pool', 'energie', 20),
  ('^AGREGIO', 'Agregio', 'energie', 20),
  ('^ALBIOMA', 'Albioma', 'energie', 20),
  ('^GREENYELLOW', 'GreenYellow', 'energie', 20),
  ('^ARTELYS', 'Artelys', 'energie', 20),
  ('^(CEA|COMMISSARIAT A L.?ENERGIE ATOMIQUE)\M', 'CEA', 'recherche', 20),
  ('^COMMISSION DE REGULATION DE L.?ENERGIE|^CRE\M', 'CRE', 'public', 20),
  ('^AUTORITE DE SURETE NUCLEAIRE|^ASN\M', 'ASN', 'public', 20),
  ('^ANDRA\M', 'Andra', 'public', 20),
  ('^(IRSN|INSTITUT (DE )?RADIOPROTECTION)', 'IRSN', 'public', 20),
  ('^(INTERNATIONAL ENERGY AGENCY|IEA|AGENCE INTERNATIONALE DE L.?ENERGIE)\M', 'AIE', 'public', 20),

  -- Industrie, matériaux, chimie
  ('^AIR LIQUIDE', 'Air Liquide', 'industrie', 20),
  ('^MICHELIN', 'Michelin', 'industrie', 20),
  ('^ARKEMA', 'Arkema', 'sante_chimie', 20),
  ('^SAINT.?GOBAIN', 'Saint-Gobain', 'industrie', 20),
  ('^(ARCELOR|INDUSTEEL)', 'ArcelorMittal', 'industrie', 20),
  ('^IMERYS', 'Imerys', 'industrie', 20),
  ('^CONSTELLIUM', 'Constellium', 'industrie', 20),
  ('^VALLOUREC', 'Vallourec', 'industrie', 20),
  ('^ERAMET', 'Eramet', 'industrie', 20),
  ('^APERAM', 'Aperam', 'industrie', 20),
  ('^(HOLCIM|LAFARGE)', 'Holcim', 'industrie', 20),
  ('^LHOIST', 'Lhoist', 'industrie', 20),
  ('^VERALLIA', 'Verallia', 'industrie', 20),
  ('^NEXANS', 'Nexans', 'industrie', 20),
  ('^SCHNEIDER ELECTRIC', 'Schneider Electric', 'industrie', 20),
  ('^SIEMENS HEALTH', 'Siemens Healthineers', 'sante_chimie', 15),
  ('^SIEMENS', 'Siemens', 'industrie', 30),
  ('^HUTCHINSON', 'Hutchinson', 'industrie', 20),
  ('^AUBERT', 'Aubert & Duval', 'industrie', 20),
  ('^RIO TINTO', 'Rio Tinto', 'industrie', 20),
  ('^(GROUPE )?OCP\M', 'OCP', 'industrie', 20),
  ('^LEGRAND', 'Legrand', 'industrie', 20),
  ('^(GE HEALTHCARE)', 'GE HealthCare', 'sante_chimie', 15),
  ('^ALSTOM', 'Alstom', 'transport', 20),
  ('^EXOTEC', 'Exotec', 'industrie', 20),
  ('^GROUPE ATLANTIC', 'Groupe Atlantic', 'industrie', 20),
  ('^STMICROELECTRONICS|^ST MICROELECTRONICS', 'STMicroelectronics', 'industrie', 20),
  ('^(BUREAU VERITAS)', 'Bureau Veritas', 'conseil', 20),
  ('^SOCOTEC', 'Socotec', 'conseil', 20),
  ('^APAVE', 'Apave', 'conseil', 20),
  ('^DNV', 'DNV', 'conseil', 20),

  -- Santé, pharma
  ('^SANOFI', 'Sanofi', 'sante_chimie', 20),
  ('^SERVIER', 'Servier', 'sante_chimie', 20),
  ('^(ESSILOR)', 'EssilorLuxottica', 'sante_chimie', 20),
  ('^EUROFINS', 'Eurofins', 'sante_chimie', 20),
  ('^ADISSEO', 'Adisseo', 'sante_chimie', 20),
  ('ASSISTANCE PUBLIQUE.{0,5}HOPITAUX DE PARIS|AP.?HP\M', 'AP-HP', 'sante_chimie', 20),
  ('^INSTITUT CURIE', 'Institut Curie', 'sante_chimie', 20),
  ('^INSERM', 'Inserm', 'recherche', 20),
  ('^WITHINGS', 'Withings', 'sante_chimie', 20),
  ('^DOCTOLIB', 'Doctolib', 'numerique', 20),
  ('^ALAN\M', 'Alan', 'finance', 20),

  -- Aéronautique, spatial, défense
  ('^(SAFRAN|SNECMA)', 'Safran', 'aero_defense', 20),
  ('^(AIRBUS|AEROSPATIALE)', 'Airbus', 'aero_defense', 20),
  ('^THALES', 'Thales', 'aero_defense', 20),
  ('^DASSAULT AVIATION', 'Dassault Aviation', 'aero_defense', 20),
  ('^NAVAL GROUP', 'Naval Group', 'aero_defense', 20),
  ('^ARIANE ?GROUP', 'ArianeGroup', 'aero_defense', 20),
  ('^MBDA', 'MBDA', 'aero_defense', 20),
  ('^ONERA', 'ONERA', 'recherche', 20),
  ('^(DGA|DIRECTION GENERALE DE L.?ARMEMENT)\M', 'DGA', 'public', 15),
  ('^(MINISTERE DES ARMEES|MINISTERE DE LA DEFENSE|MARINE NATIONALE|ARMEE DE)', 'Ministère des Armées', 'public', 15),
  ('^ALCATEL SPACE', 'Thales', 'aero_defense', 20),
  ('^SYSNAV', 'Sysnav', 'aero_defense', 20),
  ('^IDEMIA', 'Idemia', 'numerique', 20),

  -- Transport, mobilité
  ('^(RENAULT|GROUPE RENAULT|AMPERE)', 'Renault', 'transport', 20),
  ('^(STELLANTIS|PSA|PEUGEOT)', 'Stellantis', 'transport', 20),
  ('^VALEO', 'Valeo', 'transport', 20),
  ('^(FORVIA|FAURECIA)', 'Forvia', 'transport', 20),
  ('^(OPMOBILITY|PLASTIC OMNIUM)', 'OPmobility', 'transport', 20),
  ('^ACC AUTOMOTIVE', 'ACC', 'transport', 20),
  ('^SNCF', 'SNCF', 'transport', 20),
  ('^RATP', 'RATP', 'transport', 20),
  ('^KEOLIS', 'Keolis', 'transport', 20),
  ('^AIR FRANCE', 'Air France-KLM', 'transport', 20),
  ('^(GROUPE ADP|AEROPORTS DE PARIS)', 'Groupe ADP', 'transport', 20),
  ('^CMA.?CGM', 'CMA CGM', 'transport', 20),
  ('^CEVA LOGISTICS', 'CEVA Logistics', 'transport', 20),
  ('^SOCIETE DES GRANDS PROJETS|^SOCIETE DU GRAND PARIS', 'Société des grands projets', 'public', 20),
  ('^UBER\M', 'Uber', 'numerique', 20),

  -- Banque, assurance, finance
  ('^BNP', 'BNP Paribas', 'finance', 20),
  ('^(SOCIETE GENERALE|SGCIB)', 'Société Générale', 'finance', 20),
  ('^CREDIT AGRICOLE', 'Crédit Agricole', 'finance', 20),
  ('^AMUNDI', 'Amundi', 'finance', 20),
  ('^(NATIXIS|BPCE|BRED\M|BANQUE POPULAIRE|CAISSE D.?EPARGNE)', 'BPCE', 'finance', 20),
  ('^MIROVA', 'Mirova', 'finance', 20),
  ('^AXA\M', 'AXA', 'finance', 20),
  ('^ALLIANZ', 'Allianz', 'finance', 20),
  ('^MORGAN STANLEY', 'Morgan Stanley', 'finance', 20),
  ('^GOLDMAN SACHS', 'Goldman Sachs', 'finance', 20),
  ('^J\.? ?P\.? ?MORGAN', 'JPMorgan', 'finance', 20),
  ('^HSBC', 'HSBC', 'finance', 20),
  ('^BARCLAYS', 'Barclays', 'finance', 20),
  ('^DEUTSCHE BANK', 'Deutsche Bank', 'finance', 20),
  ('^CITI(GROUP|BANK)?\M', 'Citi', 'finance', 20),
  ('^ROTHSCHILD', 'Rothschild & Co', 'finance', 20),
  ('^BPI ?FRANCE', 'Bpifrance', 'finance', 20),
  ('^(GROUPE )?CAISSE DES DEPOTS', 'Caisse des Dépôts', 'finance', 20),
  ('^BANQUE DE FRANCE', 'Banque de France', 'public', 20),
  ('^(AGENCE FRANCAISE DE DEVELOPPEMENT|AFD)\M', 'AFD', 'public', 20),
  ('^PROPARCO', 'Proparco', 'finance', 20),
  ('^ARDIAN', 'Ardian', 'finance', 20),
  ('^QUBE RESEARCH', 'Qube Research & Technologies', 'finance', 20),
  ('^SQUAREPOINT', 'Squarepoint Capital', 'finance', 20),
  ('^(CAPITAL FUND MANAGEMENT|CFM)\M', 'Capital Fund Management', 'finance', 20),
  ('^MILLENNIUM', 'Millennium', 'finance', 20),
  ('^LA BANQUE POSTALE', 'La Banque Postale', 'finance', 20),
  ('^(WORLD BANK|BANQUE MONDIALE|IFC\M|INTERNATIONAL FINANCE CORPORATION)', 'Banque mondiale', 'public', 20),
  ('^(BANQUE EUROPEENNE D.?INVESTISSEMENT|EUROPEAN INVESTMENT BANK|BEI)\M', 'BEI', 'public', 20),
  ('^DESCARTES UNDERWRITING', 'Descartes Underwriting', 'finance', 20),
  ('^MUREX', 'Murex', 'numerique', 20),
  ('^PENNYLANE', 'Pennylane', 'numerique', 20),

  -- Conseil
  ('BOSTON CONSULTING|^BCG\M', 'BCG', 'conseil', 20),
  ('^MC ?KINSEY', 'McKinsey', 'conseil', 20),
  ('^BAIN\M', 'Bain & Company', 'conseil', 20),
  ('^ROLAND BERGER', 'Roland Berger', 'conseil', 20),
  ('^OLIVER WYMAN', 'Oliver Wyman', 'conseil', 20),
  ('^(A\.? ?T\.? )?KEARNEY', 'Kearney', 'conseil', 20),
  ('^ARTHUR D\.? ?LITTLE', 'Arthur D. Little', 'conseil', 20),
  ('^DELOITTE', 'Deloitte', 'conseil', 20),
  ('^(EY|ERNST & YOUNG)\M', 'EY', 'conseil', 20),
  ('^KPMG', 'KPMG', 'conseil', 20),
  ('^(PWC|PRICEWATERHOUSE)', 'PwC', 'conseil', 20),
  ('^ACCENTURE', 'Accenture', 'conseil', 20),
  ('^CAPGEMINI', 'Capgemini', 'conseil', 20),
  ('^WAVESTONE', 'Wavestone', 'conseil', 20),
  ('^SIA PARTNERS', 'Sia Partners', 'conseil', 20),
  ('^E.?CUBE', 'E-CUBE Strategy Consultants', 'conseil', 20),
  ('^ADVANCY', 'Advancy', 'conseil', 20),
  ('^ARGON', 'Argon & Co', 'conseil', 20),
  ('^KEA\M', 'Kea & Partners', 'conseil', 20),
  ('^ALIX ?PARTNERS', 'AlixPartners', 'conseil', 20),
  ('^ALVAREZ', 'Alvarez & Marsal', 'conseil', 20),
  ('^EKIMETRICS', 'Ekimetrics', 'conseil', 20),
  ('^ARTEFACT', 'Artefact', 'conseil', 20),
  ('^HEADMIND', 'Headmind Partners', 'conseil', 20),
  ('^BEARING ?POINT', 'BearingPoint', 'conseil', 20),
  ('^CARBONE ?4', 'Carbone 4', 'conseil', 20),
  ('^BLUNOMY', 'Blunomy', 'conseil', 20),
  ('^ONEPOINT', 'onepoint', 'conseil', 20),
  ('^EGON ZEHNDER', 'Egon Zehnder', 'conseil', 20),
  ('^QUANTIS', 'Quantis', 'conseil', 20),
  ('^ERM\M', 'ERM', 'conseil', 20),
  ('^GREENFLEX', 'Greenflex', 'conseil', 20),
  ('^HINICIO', 'Hinicio', 'conseil', 20),
  ('^ORESYS', 'Oresys', 'conseil', 20),
  ('^CYLAD', 'Cylad Consulting', 'conseil', 20),
  ('^AVENCORE', 'Avencore', 'conseil', 20),
  ('^ADVIZEO', 'Advizeo', 'conseil', 20),

  -- Numérique, télécoms
  ('^(GOOGLE|ALPHABET)', 'Google', 'numerique', 20),
  ('^(AMAZON|AWS)\M', 'Amazon', 'numerique', 20),
  ('^MICROSOFT', 'Microsoft', 'numerique', 20),
  ('^(META|FACEBOOK)\M', 'Meta', 'numerique', 20),
  ('^APPLE\M', 'Apple', 'numerique', 20),
  ('^IBM\M', 'IBM', 'numerique', 20),
  ('^NVIDIA', 'NVIDIA', 'numerique', 20),
  ('^DATADOG', 'Datadog', 'numerique', 20),
  ('^CRITEO', 'Criteo', 'numerique', 20),
  ('^MISTRAL', 'Mistral AI', 'numerique', 20),
  ('^AMADEUS', 'Amadeus', 'numerique', 20),
  ('^ORANGE', 'Orange', 'numerique', 20),
  ('^SAP\M', 'SAP', 'numerique', 20),
  ('^PALANTIR', 'Palantir', 'numerique', 20),
  ('^HUAWEI', 'Huawei', 'numerique', 20),
  ('^UBISOFT', 'Ubisoft', 'numerique', 20),
  ('^PIGMENT', 'Pigment', 'numerique', 20),
  ('^INSTADEEP', 'InstaDeep', 'numerique', 20),
  ('^ATOS', 'Atos', 'numerique', 20),
  ('^CGI\M', 'CGI', 'numerique', 20),
  ('^INETUM', 'Inetum', 'numerique', 20),
  ('^SOPRA', 'Sopra Steria', 'numerique', 20),
  ('^ALTEN', 'Alten', 'conseil', 20),
  ('^(DASSAULT SYSTEMES|EXALEAD)', 'Dassault Systèmes', 'numerique', 20),
  ('^ESI GROUP', 'ESI Group', 'numerique', 20),
  ('^ALICE (&|AND) BOB', 'Alice & Bob', 'numerique', 20),
  ('^HITACHI', 'Hitachi', 'industrie', 20),
  ('^DEEPKI', 'Deepki', 'numerique', 20),
  ('^BIGBLUE', 'Bigblue', 'numerique', 20),
  ('^WANDERCRAFT', 'Wandercraft', 'sante_chimie', 20),

  -- Construction, ingénierie, immobilier
  ('^VINCI', 'Vinci', 'construction', 20),
  ('^BOUYGUES', 'Bouygues', 'construction', 20),
  ('^EIFFAGE', 'Eiffage', 'construction', 20),
  ('^COLAS', 'Colas', 'construction', 20),
  ('^SOLETANCHE', 'Soletanche Bachy', 'construction', 20),
  ('^EQUANS', 'Equans', 'construction', 20),
  ('^SPIE\M', 'SPIE', 'construction', 20),
  ('^IDEX\M', 'Idex', 'energie', 20),
  ('^JLL\M', 'JLL', 'construction', 20),
  ('^(EGIS|ARTELIA|SETEC|TRACTEBEL)', null, 'construction', 20),
  ('^CSTB', 'CSTB', 'recherche', 20),

  -- Environnement
  ('^SUEZ', 'Suez', 'environnement', 20),
  ('^VEOLIA', 'Veolia', 'environnement', 20),
  ('^SAUR\M', 'Saur', 'environnement', 20),

  -- Luxe, consommation, distribution
  ('^L.?OREAL', 'L''Oréal', 'conso', 20),
  ('^(LVMH|LOUIS VUITTON)', 'LVMH', 'conso', 20),
  ('^HERMES', 'Hermès', 'conso', 20),
  ('^CHANEL', 'Chanel', 'conso', 20),
  ('^(CARTIER|RICHEMONT)', 'Richemont', 'conso', 20),
  ('^DANONE', 'Danone', 'conso', 20),
  ('^NESTLE', 'Nestlé', 'conso', 20),
  ('^PERNOD', 'Pernod Ricard', 'conso', 20),
  ('^CARREFOUR', 'Carrefour', 'conso', 20),
  ('^GROUPE SEB', 'Groupe SEB', 'conso', 20),
  ('^SAVENCIA', 'Savencia', 'conso', 20),
  ('^TEREOS', 'Tereos', 'conso', 20),
  ('^PHILIP MORRIS', 'Philip Morris', 'conso', 20),
  ('^LA POSTE', 'La Poste', 'transport', 20),

  -- Secteur public, recherche, enseignement
  ('^(ADEME|AGENCE DE L.?ENVIRONNEMENT ET DE LA MAITRISE)', 'ADEME', 'public', 20),
  ('^CNRS|CENTRE NATIONAL DE LA RECHERCHE SCIENTIFIQUE', 'CNRS', 'recherche', 20),
  ('^INRIA', 'Inria', 'recherche', 20),
  ('^INRAE?\M', 'INRAE', 'recherche', 20),
  ('^BRGM|BUREAU (DE )?RECHERCHES GEOLOGIQUES', 'BRGM', 'recherche', 20),
  ('^INERIS', 'Ineris', 'public', 20),
  ('^IFREMER', 'Ifremer', 'recherche', 20),
  ('^CEREMA', 'Cerema', 'public', 20),
  ('^ARCEP', 'Arcep', 'public', 20),
  ('^METEO.?FRANCE', 'Météo-France', 'public', 20),
  ('^IGN\M|INSTITUT GEOGRAPHIQUE NATIONAL', 'IGN', 'public', 20),
  ('^ARMINES', 'Armines', 'recherche', 20),
  ('^TRANSVALOR', 'Transvalor', 'recherche', 20),
  ('^(CORPS DES MINES|CONSEIL GENERAL DE L.?ECONOMIE)', 'Conseil général de l''économie', 'public', 20),
  ('^(DIRECTION GENERALE DES ENTREPRISES|DGE)\M', 'DGE', 'public', 20),
  ('DIRECTION GENERALE DU TRESOR', 'Direction générale du Trésor', 'public', 20),
  ('^DIRECTION GENERALE DE L.?ENERGIE ET DU CLIMAT|^DGEC\M', 'DGEC', 'public', 20),
  ('^(EUROPEAN COMMISSION|COMMISSION EUROPEENNE)', 'Commission européenne', 'public', 20),
  ('^(OECD|OCDE)', 'OCDE', 'public', 20),
  ('^EDUCATION NATIONALE', 'Éducation nationale', 'public', 20),
  ('^EUROPEAN PATENT OFFICE|^OFFICE EUROPEEN DES BREVETS', 'Office européen des brevets', 'public', 20),
  ('^ACADEMIE DES TECHNOLOGIES', 'Académie des technologies', 'recherche', 20),
  ('^ECOLE POLYTECHNIQUE FEDERALE|^EPFL', 'EPFL', 'recherche', 15),
  ('^ECOLE POLYTECHNIQUE', 'École polytechnique', 'recherche', 20),
  ('^ETH ZURICH', 'ETH Zurich', 'recherche', 20),
  ('^CENTRALE ?SUPELEC', 'CentraleSupélec', 'recherche', 20),

  -- Mots-clés : le secteur seul, pour tout ce qu'aucun groupe n'a reconnu.
  ('MINISTER|MINISTRY|PREFECTURE|\mDREAL\M|CONSEIL (REGIONAL|DEPARTEMENTAL)|\mMAIRIE\M|\mVILLE DE\M|AMBASSADE|EMBASSY|\mREGION\M|AGENCE NATIONALE|DIRECTION GENERALE|COUR DES COMPTES|ASSEMBLEE NATIONALE|\mSENAT\M', null, 'public', 900),
  ('HOPITA|HOSPITAL|CLINIQU|CLINIC|PHARMA|\mSANTE\M|HEALTH|MEDIC|\mBIO|THERAPEUT|CHIMI|CHEMIC', null, 'sante_chimie', 900),
  ('BANQUE|\mBANK|CAPITAL|ASSET|INVEST|FINANC|ASSURANCE|INSURANCE|GESTION DE PORTEFEUILLE|PRIVATE EQUITY|\mFUND', null, 'finance', 900),
  ('CONSULT|CONSEIL|ADVISORY|ADVISORS|STRATEG', null, 'conseil', 900),
  ('ENERG|SOLAIRE|SOLAR|EOLIEN|\mWIND|NUCLE|PETRO|\mOIL\M|\mGAS\M|\mGAZ\M|HYDROG|ELECTRI|POWER', null, 'energie', 900),
  ('UNIVERSIT|\mECOLE\M|SCHOOL|INSTITUT|LABORA|RESEARCH|RECHERCHE|ACADEM|\mCOLLEGE\M', null, 'recherche', 900),
  ('SOFTWARE|DIGITAL|\mDATA|INFORMATIQUE|LOGICIEL|\mCLOUD|CYBER|TELECOM|\mAI\M|ROBOT|\mTECH\M|TECHNOLOG|\mLABS?\M', null, 'numerique', 900),
  ('CONSTRUCTION|\mBTP\M|IMMOBILI|REAL ESTATE|BATIMENT|ARCHITECT|INGENIERIE|ENGINEERING|TRAVAUX', null, 'construction', 900),
  ('AERO|SPACE|SPATIAL|DEFEN[CS]E|AVIATION', null, 'aero_defense', 900),
  ('AUTOMOBILE|AUTOMOTIVE|MOTORS|\mRAIL|FERROVIAIRE|TRANSPORT|LOGISTI|AIRLINE|AEROPORT|SHIPPING|MARITIME|MOBILIT', null, 'transport', 900),
  ('MINING|MINIER|MINERA|STEEL|ACIER|METAL|MATERIA|CIMENT|CEMENT|VERRE|GLASS|INDUSTRI|MANUFACTUR', null, 'industrie', 900),
  ('\mEAU(X)?\M|WATER|ENVIRONNEMENT|ENVIRONMENT|DECHET|WASTE|RECYCL|CLIMAT', null, 'environnement', 900),
  ('LUXE|LUXURY|COSMET|\mFOOD|ALIMENT|RETAIL|DISTRIBUTION|BEVERAGE|BOISSON', null, 'conso', 900);


-- ─────────────────────────────────────────────────────────────────────
-- 2. Classer une entreprise
-- ─────────────────────────────────────────────────────────────────────

-- Le nom affiché quand aucun groupe ne le reconnaît : sans la parenthèse
-- finale ni la forme juridique.
create or replace function public.nettoyer_entreprise(nom text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select nullif(btrim(regexp_replace(
           regexp_replace(btrim(nom), '\s*\([^)]*\)\s*$', ''),
           '[\s,]+(S\.?A\.?S?|S\.?E\.?|SARL|LTD\.?|LIMITED|INC\.?|GMBH|S\.?P\.?A\.?|B\.?V\.?|AG|PLC|LLC)\.?$', '', 'i')), '')
$$;

create or replace function public.classer_entreprise(nom text, out groupe text, out secteur text)
language plpgsql
stable
set search_path = public, pg_temp
as $$
declare
  n text;
  r record;
begin
  if nom is null or btrim(nom) = '' then
    return;
  end if;
  n := public.immutable_unaccent(upper(btrim(nom)));
  for r in
    select eg.groupe as g, eg.secteur as s
    from public.entreprise_groupes eg
    where n ~ eg.motif
    order by eg.priorite, eg.id
  loop
    if groupe is null and r.g is not null then groupe := r.g; end if;
    if secteur is null and r.s is not null then secteur := r.s; end if;
    exit when groupe is not null and secteur is not null;
  end loop;
  groupe := coalesce(groupe, public.nettoyer_entreprise(nom));
end;
$$;


-- ─────────────────────────────────────────────────────────────────────
-- 3. Colonnes des fiches
-- ─────────────────────────────────────────────────────────────────────

alter table public.contacts add column if not exists groupe  text;
alter table public.contacts add column if not exists secteur text;

-- Niveau hiérarchique, tiré du poste. Grossier par nature, mais c'est ce
-- qui distingue d'un coup d'œil qui peut commander une étude.
alter table public.contacts add column if not exists niveau text
  generated always as (
    case
      when titre_poste is null or btrim(titre_poste) = '' then null
      when public.immutable_unaccent(titre_poste) ~* 'vice.?president|\mVP\M' then 'directeur'
      -- « Partner » et « associé » seulement en tête ou qualifiés : un
      -- « Marketing Science Partner » n'est pas associé d'un cabinet. Pas
      -- d'« owner » : c'est le plus souvent un « Product Owner ».
      when public.immutable_unaccent(titre_poste) ~* '\m(ceo|pdg|president|directeur general|directrice generale|general manager|managing director|founder|fondat|co.?found|gerant|secretaire general|chairman)|(managing|senior|equity|founding) partner|^(partner|associe)\M' then 'dirigeant'
      when public.immutable_unaccent(titre_poste) ~* '(directeur|directrice|director|head of|chief|\mcto\M|\mcfo\M|\mcoo\M|\mcio\M|\mcdo\M|\mcso\M)' then 'directeur'
      when public.immutable_unaccent(titre_poste) ~* '(manager|responsable|chef de|\mlead\M|team leader|principal|chef d.?equipe)' then 'manager'
      else 'expert'
    end
  ) stored;

create index if not exists contacts_groupe_idx  on public.contacts (groupe);
create index if not exists contacts_secteur_idx on public.contacts (secteur);
create index if not exists contacts_niveau_idx  on public.contacts (niveau);

create or replace function public.classer_contact()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' or new.entreprise_actuelle is distinct from old.entreprise_actuelle then
    select x.groupe, x.secteur into new.groupe, new.secteur
    from public.classer_entreprise(new.entreprise_actuelle) x;
  end if;
  return new;
end;
$$;

drop trigger if exists classer_contact on public.contacts;
create trigger classer_contact before insert or update of entreprise_actuelle on public.contacts
  for each row execute function public.classer_contact();

-- Remplissage initial, une fois par libellé distinct (6 325, pas 15 737).
-- Les triggers d'horodatage et de journal sont suspendus le temps de ce
-- calcul : sinon chaque fiche paraîtrait « modifiée » aujourd'hui, et le
-- journal d'activité recevrait 15 737 lignes sans intérêt.
alter table public.contacts disable trigger touch_updated;
alter table public.contacts disable trigger write_audit;

-- Trois fiches pointaient vers un profil supprimé (updated_by orphelin,
-- bien que la contrainte soit marquée valide). L'ajout de la colonne
-- calculée réécrit la table : la mise à jour suivante revérifie alors les
-- clés étrangères et échouerait. On répare avant, triggers suspendus (sinon
-- touch_updated remettrait l'ancienne valeur).
update public.contacts c
   set updated_by = null
 where c.updated_by is not null
   and not exists (select 1 from public.profiles p where p.id = c.updated_by);

-- « lateral » et non (classer_entreprise(e)).* : cette dernière forme
-- appelle la fonction une fois par colonne du résultat.
update public.contacts c
   set groupe = x.groupe, secteur = x.secteur
  from (
    select d.e, k.groupe, k.secteur
    from (select distinct entreprise_actuelle as e from public.contacts where entreprise_actuelle is not null) d
    cross join lateral public.classer_entreprise(d.e) k
  ) x
 where c.entreprise_actuelle = x.e;

alter table public.contacts enable trigger touch_updated;
alter table public.contacts enable trigger write_audit;

-- Après correction de la table de correspondance.
create or replace function public.reclasser_entreprises()
returns int
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare n int;
begin
  if not public.has_perm('contacts.merge') then
    raise exception 'Réservé à qui gère la qualité de l''annuaire' using errcode = '42501';
  end if;
  with x as (
    select d.e, k.groupe, k.secteur
    from (select distinct entreprise_actuelle as e from public.contacts where entreprise_actuelle is not null) d
    cross join lateral public.classer_entreprise(d.e) k
  )
  update public.contacts c
     set groupe = x.groupe, secteur = x.secteur
    from x
   where c.entreprise_actuelle = x.e
     and (c.groupe is distinct from x.groupe or c.secteur is distinct from x.secteur);
  get diagnostics n = row_count;
  return n;
end;
$$;


-- ─────────────────────────────────────────────────────────────────────
-- 4. Prospectable, déjà client
-- ─────────────────────────────────────────────────────────────────────

-- Probablement en poste (diplômé il y a moins de 45 ans), employeur connu,
-- et ni l'école, ni indépendant, ni sans activité, ni retraité, ni opposé.
create or replace function public.contact_prospectable(c public.contacts)
returns boolean
language sql
stable
set search_path = public, pg_temp
as $$
  select not coalesce(c.do_not_contact, false)
     and nullif(btrim(coalesce(c.entreprise_actuelle, '')), '') is not null
     and coalesce(c.annee_obtention_diplome, 0) >= extract(year from current_date)::int - 45
     and coalesce(c.secteur, '') not in ('ecole', 'independant', 'sans_activite')
     and public.immutable_unaccent(coalesce(c.titre_poste, '')) !~* '(retrait|retired)'
$$;

-- Les groupes des clients de nos missions passées.
create or replace function public.groupes_clients()
returns setof text
language sql
stable
set search_path = public, pg_temp
as $$
  select distinct x.groupe
  from public.missions m
  cross join lateral public.classer_entreprise(m.client_name) x
  where nullif(btrim(coalesce(m.client_name, '')), '') is not null
    and x.groupe is not null
$$;


-- ─────────────────────────────────────────────────────────────────────
-- 5. Recherche filtrée
--    Filtres (jsonb, tous facultatifs) :
--      q, statut ('__aucun__' = sans statut), demarche_par (uuid),
--      jamais_demarche, prospectables, deja_client (booléens),
--      secteur ('__inconnu__' = sans secteur), niveau ('decideurs' =
--      dirigeants et directeurs), groupe, promo_min, promo_max,
--      zone ('france' | 'etranger'), ids (tableau d'uuid).
-- ─────────────────────────────────────────────────────────────────────

create or replace function public.annuaire_filtre(filtres jsonb)
returns setof public.contacts
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select c.*
  from public.contacts c
  where (coalesce(filtres->>'q', '') = ''
         or c.search_blob like '%' || public.immutable_unaccent(lower(btrim(filtres->>'q'))) || '%')
    and (filtres->>'statut' is null
         or (filtres->>'statut' = '__aucun__' and c.status is null)
         or c.status = filtres->>'statut')
    and (filtres->>'demarche_par' is null
         or exists (select 1 from public.contact_interactions i
                    where i.contact_id = c.id and i.created_by = (filtres->>'demarche_par')::uuid))
    and (not coalesce((filtres->>'jamais_demarche')::boolean, false)
         or not exists (select 1 from public.contact_interactions i where i.contact_id = c.id))
    and (not coalesce((filtres->>'prospectables')::boolean, false) or public.contact_prospectable(c))
    and (not coalesce((filtres->>'deja_client')::boolean, false)
         or c.groupe in (select public.groupes_clients()))
    and (filtres->>'secteur' is null
         or (filtres->>'secteur' = '__inconnu__' and c.secteur is null)
         or c.secteur = filtres->>'secteur')
    and (filtres->>'niveau' is null
         or (filtres->>'niveau' = 'decideurs' and c.niveau in ('dirigeant', 'directeur'))
         or c.niveau = filtres->>'niveau')
    and (filtres->>'groupe' is null or c.groupe = filtres->>'groupe')
    and (filtres->>'promo_min' is null or c.annee_obtention_diplome >= (filtres->>'promo_min')::int)
    and (filtres->>'promo_max' is null or c.annee_obtention_diplome <= (filtres->>'promo_max')::int)
    and (filtres->>'zone' is null
         or (filtres->>'zone' = 'france' and c.pays = 'France')
         or (filtres->>'zone' = 'etranger' and c.pays is not null and c.pays <> 'France'))
    and (filtres->'ids' is null
         or c.id in (select jsonb_array_elements_text(filtres->'ids')::uuid))
$$;

create or replace function public.annuaire_contacts(filtres jsonb default '{}', lim int default 50, off int default 0)
returns table (
  contact          jsonb,
  total            bigint,
  assignee_id      uuid,
  assignee_nom     text,
  last_contact_at  timestamptz,
  last_contact_by  uuid,
  last_contact_nom text,
  last_channel     text,
  nb_interactions  bigint,
  deja_client      boolean,
  prospectable     boolean
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with clients as materialized (select public.groupes_clients() as g),
  page as (
    select x.id, count(*) over () as total
    from public.annuaire_filtre(filtres) x
    order by x.nom, x.prenom
    limit lim offset off
  )
  -- Les jointures d'enrichissement viennent après la limite (cf. 019).
  select
    to_jsonb(c.*),
    p.total,
    a.assigned_to,
    nullif(btrim(coalesce(pa.prenom, '') || ' ' || coalesce(pa.nom, '')), ''),
    li.occurred_at,
    li.created_by,
    nullif(btrim(coalesce(pi.prenom, '') || ' ' || coalesce(pi.nom, '')), ''),
    li.channel,
    coalesce(ni.n, 0),
    c.groupe in (select g from clients),
    public.contact_prospectable(c)
  from page p
  join public.contacts c on c.id = p.id
  left join public.contact_assignments a on a.contact_id = c.id and a.released_at is null
  left join public.profiles pa on pa.id = a.assigned_to
  left join lateral (
    select i.occurred_at, i.created_by, i.channel
    from public.contact_interactions i
    where i.contact_id = c.id
    order by i.occurred_at desc
    limit 1
  ) li on true
  left join public.profiles pi on pi.id = li.created_by
  left join lateral (
    select count(*) as n from public.contact_interactions i where i.contact_id = c.id
  ) ni on true
  order by c.nom, c.prenom;
$$;

-- Compteurs des filtres : pour chaque facette, le décompte SANS son propre
-- filtre, avec tous les autres — « Énergie (1 234) » reste vrai quand on a
-- déjà choisi « Conseil ».
create or replace function public.annuaire_facettes(filtres jsonb default '{}')
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'total', (select count(*) from public.annuaire_filtre(filtres)),
    'secteurs', coalesce((
      select jsonb_object_agg(k, n) from (
        select coalesce(x.secteur, '__inconnu__') as k, count(*) as n
        from public.annuaire_filtre(filtres - 'secteur') x group by 1) s), '{}'::jsonb),
    'niveaux', coalesce((
      select jsonb_object_agg(k, n) from (
        select coalesce(x.niveau, '__inconnu__') as k, count(*) as n
        from public.annuaire_filtre(filtres - 'niveau') x group by 1) s), '{}'::jsonb),
    'prospectables', (select count(*) from public.annuaire_filtre((filtres - 'prospectables') || '{"prospectables": true}'::jsonb))
  );
$$;


-- ─────────────────────────────────────────────────────────────────────
-- 6. Export pour l'IA
--    Plafonné (300 lignes) et journalisé : la base d'alumni est le
--    patrimoine de la JuMP, elle ne sort pas en entier sans trace.
--    Quand le filtre en donne plus, on exporte les plus prometteurs
--    d'abord : prospectables, déjà clients, décideurs, jamais démarchés.
-- ─────────────────────────────────────────────────────────────────────

create table if not exists public.contact_exports (
  id          bigint      generated always as identity primary key,
  exported_by uuid        references public.profiles(id) on delete set null default auth.uid(),
  nb          int         not null,
  disponibles int         not null,
  filtres     jsonb       not null default '{}',
  created_at  timestamptz not null default now()
);

alter table public.contact_exports enable row level security;
drop policy if exists "contact_exports: select" on public.contact_exports;
create policy "contact_exports: select" on public.contact_exports
  for select to authenticated using (exported_by = auth.uid() or public.has_perm('audit.read'));
drop policy if exists "contact_exports: insert" on public.contact_exports;
create policy "contact_exports: insert" on public.contact_exports
  for insert to authenticated with check (exported_by = auth.uid());

create or replace function public.exporter_contacts(filtres jsonb default '{}', limite int default 300)
returns table (
  numero         text,
  prenom         text,
  nom            text,
  promo          int,
  mastere        text,
  poste          text,
  niveau         text,
  entreprise     text,
  groupe         text,
  secteur        text,
  ville          text,
  pays           text,
  linkedin       text,
  fiche_alumni   text,
  statut         text,
  dernier_contact date,
  demarche_par   text,
  deja_client    boolean,
  prospectable   boolean,
  disponibles    bigint
)
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  plafond int := least(greatest(coalesce(limite, 300), 1), 300);
  dispo   bigint;
begin
  select count(*) into dispo from public.annuaire_filtre(filtres);

  insert into public.contact_exports (exported_by, nb, disponibles, filtres)
  values (auth.uid(), least(dispo, plafond)::int, dispo::int, filtres);

  return query
  with clients as materialized (select public.groupes_clients() as g),
  base as (
    select c.*, (c.groupe in (select g from clients)) as client, public.contact_prospectable(c) as prosp
    from public.annuaire_filtre(filtres) c
  )
  select
    b.id_profil, b.prenom, b.nom, b.annee_obtention_diplome, b.diplomes, b.titre_poste, b.niveau,
    b.entreprise_actuelle, b.groupe, b.secteur, b.ville, b.pays, b.linkedin, b.mpa_profile,
    ps.label, li.occurred_at::date,
    nullif(btrim(coalesce(pi.prenom, '') || ' ' || coalesce(pi.nom, '')), ''),
    b.client, b.prosp, dispo
  from base b
  left join public.prospect_statuses ps on ps.code = b.status
  left join lateral (
    select i.occurred_at, i.created_by from public.contact_interactions i
    where i.contact_id = b.id order by i.occurred_at desc limit 1
  ) li on true
  left join public.profiles pi on pi.id = li.created_by
  order by b.prosp desc, b.client desc,
           case b.niveau when 'dirigeant' then 1 when 'directeur' then 2 when 'manager' then 3 when 'expert' then 4 else 5 end,
           (li.occurred_at is null) desc,
           b.annee_obtention_diplome desc nulls last,
           b.nom, b.prenom
  limit plafond;
end;
$$;

grant execute on function public.annuaire_contacts(jsonb, int, int), public.annuaire_facettes(jsonb),
                          public.exporter_contacts(jsonb, int), public.reclasser_entreprises(),
                          public.annuaire_filtre(jsonb), public.classer_entreprise(text),
                          public.contact_prospectable(public.contacts), public.groupes_clients()
  to authenticated;

commit;
