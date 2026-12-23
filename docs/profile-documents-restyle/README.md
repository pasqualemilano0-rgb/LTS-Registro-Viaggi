# LTS — Restyling profilo e documenti (proposta mobile)

Anteprime di riferimento approvate, ricostruite con l'identità fittizia «Autista Demo».
Mesi, scadenze e file sono esempi grafici, non dati aziendali né documenti reali.

| Profilo | Cedolini |
| --- | --- |
| ![Il mio profilo](01-Il-mio-profilo.png) | ![I miei documenti: cedolini](02-I-miei-documenti-Cedolini.png) |
| Scadenze personali | Archivio personale |
| ![Scadenze](03-I-miei-documenti-Personali.png) | ![Archivio file](04-I-miei-documenti-Archivio.png) |

Il profilo su schermi mobili usa l'intera area e rispetta le safe area iOS.
Su desktop mantiene un dialog centrato. La veste dei documenti è caricata solo
nelle due entrate autista (`documenti/` e `viaggi/documenti/`).
Le anteprime illustrano il layout, non azioni nuove: il pulsante Apri PDF mantiene
la conferma di disponibilità prima dell'accesso ai bytes e il download nel
visualizzatore esistente. Ruoli, autorizzazioni, backup, sincronizzazione,
notifiche, scadenze, caricamento e gestione file restano invariati.

Nessuna modifica infrastrutturale, deploy o merge.
