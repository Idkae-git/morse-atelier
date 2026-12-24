const option = (id, label, detail = "") => ({ id, label, detail });
const note = (title, text, proof = false) => ({ title, text, proof });
const pick = (answer, options, label) => ({ type: "pick", answer, options, label });
const order = (answer, options, label) => ({ type: "order", answer, options, label });
const dial = (answer, label) => ({ type: "dial", answer, label });
const choice = (label, options, flag) => ({ type: "choice", label, options, flag });
const scene = (chapter, place, title, text, spec = {}) => ({ chapter, place, title, text, ...spec });

export const INCIDENTS = [
  { frequency: 4, call: "AUBE 17", tide: "EST BAS", time: "0030" },
  { frequency: 7, call: "AUBE 23", tide: "NORD HAUT", time: "0110" }
];

const firstRoutes = [
  option("cove", "Descendre à la crique", "Le canot de sauvetage et les carnets des dockers."),
  option("rail", "Suivre la voie ferrée", "Le train de secours et les registres du fret."),
  option("ridge", "Remonter la crête", "Les instruments météo et le témoignage des guetteurs.")
];
const currentRoutes = [
  option("archive", "Entrer dans les archives", "Mettre la main sur les ordres d’évacuation originaux."),
  option("cistern", "Descendre dans la citerne", "Remonter la voix de la gardienne par le tube d’écoute.")
];
const dispatch = [
  option("basin", "Ouvrir le bassin du sud", "Le ferry vient à vous, guidé par les feux du chenal."),
  option("headland", "Envoyer la vedette", "Le ferry reste au large. Vous lancez le secours depuis la pointe.")
];

export function campaignScenes(incident) {
  return {
    tune: scene(0, "watch", "Un appel sur la veille de nuit",
      "23 h 47. Le phare s’éteint. Sur la vitre du sémaphore, un post-it signé Leïla dit : « S’ils coupent la lumière, écoute la veille. » Plusieurs fréquences se chevauchent.",
      { kind: "tune", next: "call", instructions: {
        radio: "Cherchez la porteuse sur le cadran. Le niveau du signal monte quand vous approchez du canal.",
        navigation: "Ouvrez le dossier d’arrivée pendant que l’autre poste règle le cadran."
      }, navigation: [note("Bulletin du port", "Le ferry Aube était attendu à 23 h 30. Les trois bâtiments de veille conservent chacun une partie des arrivées de la nuit.")] }),
    call: scene(0, "watch", "Les arrivées de la nuit",
      "Une voix de détresse émerge. On entend un carillon, puis un signal répété. Le port a classé deux appels du même ferry dans des bâtiments différents.",
      { signal: incident.call, beacon: true, next: "tide", answer: pick("watch", [
        option("jetty", "Le coffre de la jetée"), option("warehouse", "L’armoire du hangar"), option("watch", "Le guichet du sémaphore")
      ], "Ouvrir le dossier"), markers: ["jetty", "warehouse", "watch"],
      radio: [note("Bande de la balise", "Le préfixe désigne le navire et le nombre désigne le dossier d’arrivée. La balise les émet dans cet ordre.")],
      navigation: [note("Bordereau des appels", incident.call.endsWith("17")
        ? "Jetée : AUBE nº 71. Hangar : ALIZE nº 17. Sémaphore : AUBE nº 17."
        : "Jetée : AUBE nº 32. Hangar : ALIZE nº 23. Sémaphore : AUBE nº 23.")],
      outcome: "Le dossier ouvert porte un cachet rouge : le ferry devait suivre les signaux du quai, même si sa veille était interrompue." }),
    tide: scene(0, "quay", "Table des eaux",
      "À la porte du quai, un cadenas remplace le préposé. Le cadran est réglé à 00:00. De l’autre côté du verre, un registre a été laissé ouvert à la bonne page.",
      { signal: incident.tide, next: "manifest", answer: dial(incident.time, "Composer l’heure HHMM"),
      radio: [note("Télégramme du marégraphe", "À transmettre : la côte puis le niveau. Le déverrouillage est réglé sur l’heure de cette marée.")],
      navigation: [note("Table des marées", "Est : basse 00 h 30, haute 00 h 50. Nord : basse 23 h 55, haute 01 h 10."), note("Étiquette du cadenas", "Quatre chiffres. Exemple : 23 h 55 s’écrit 2355.")],
      outcome: "La porte du quai s’ouvre. À l’intérieur, deux listes de passagers portent des nombres très différents." }),
    manifest: scene(0, "quay", "Ceux qui n’étaient pas sur la liste",
      "On vous a dit de chercher un petit équipage. Le registre de bord mentionne pourtant des passagers pris à l’ancienne gare, après la fermeture du guichet.",
      { signal: "DIX HUIT", next: "routes", answer: dial("24", "Inscrire le nombre total"),
      radio: [note("Compteur du pont arrière", "Dix-huit passagers transférés depuis la gare, à ajouter aux personnes inscrites sur le manifeste d’origine.")],
      navigation: [note("Première feuille du manifeste", "Équipage et passagers présents au départ : six personnes. La feuille suivante comptabilise seulement les nouvelles montées."),
        note("Talons d’embarquement", "Les 18 talons sont signés de la capitaine. Une copie avait été barrée au crayon par l’intendance.", true)],
      outcome: "Vous confirmez 24 personnes à bord. Quelqu’un a sous-estimé le nombre de gilets dans le message adressé au continent." }),
    routes: scene(1, "bridge", "Le pont a emporté la route",
      "Une bourrasque couche la rambarde. Pour atteindre le relais souterrain, il faut passer par un autre secteur de l’île. Chaque chemin a ses témoins.",
      { answer: choice("Emprunter ce chemin", firstRoutes, "route"), exits: { cove: "cove-lock", rail: "rail-current", ridge: "ridge-bearing" }, markers: firstRoutes.map(({ id }) => id),
      radio: [note("Carte de service", "Trois itinéraires relient le port au relais. Le ferry dérive entre la barre et les récifs. Aucun itinéraire ne permet de traverser le pont.")],
      instructions: { radio: "Examinez la carte de service. Votre partenaire choisira le chemin.", navigation: "Choisissez votre première piste sur la carte ou dans la liste." } }),

    "cove-lock": scene(1, "cove", "Les pompes du vieux bassin",
      "Au dépôt, l’entrée se noie sous l’écume. Trois leviers contrôlent les étapes de la vidange. Une faille dans la roche absorbe chaque nouvelle vague.",
      { signal: "AVAL 2", next: "cove-freight", answer: order(["water", "lock", "pump"], [
        option("pump", "Démarrer la pompe"), option("lock", "Fermer le sas"), option("water", "Ouvrir le trop-plein")
      ], "Faire la vidange"),
      radio: [note("Consigne de la pointe", "La marée arrive par l’aval et atteint le niveau 2. Relayez le sens et le niveau au dépôt.")],
      navigation: [note("Plaque de vidange", "Aval 1 : fermer le sas avant d’ouvrir le trop-plein. Aval 2 : ouvrir le trop-plein pour soulager le sas, fermer le sas ensuite, puis démarrer la pompe.")],
      outcome: "L’eau descend. Sur la première marche, des traces récentes mènent au chantier naval." }),
    "cove-freight": scene(1, "boatyard", "Le poids du canot",
      "Une caisse bloque la sortie du canot. Le rail du palan est corrodé. Le cadran de délestage attend la masse à retirer, puis seulement il libérera la cale.",
      { signal: "TOTAL 42", compose: true, next: "cove-lights", answer: dial("14", "Régler le délestage en kilos"),
      radio: [note("Pesée transmise par la grue", "Deux compartiments de 28 kg et 14 kg. Transmettez le mot TOTAL suivi de la masse cumulée en kilos. Le palan du chantier connaît sa propre limite.")],
      navigation: [note("Certificat du palan", "Charge maximale : 28 kg. Le cadran demande le poids à retirer de la caisse avant de la déplacer."),
        note("Craie sur le bois", "La caisse renferme des couvertures au nom du ferry Aube. Personne n’a signé leur réception.")],
      outcome: "La cale est dégagée. Le canot peut servir au secours si vous choisissez de le faire partir depuis la pointe." }),
    "cove-lights": scene(1, "cave", "L’infirmerie derrière la falaise",
      "Leïla a préparé un refuge ici. Trois lanternes et des flèches à la craie disent comment suivre ses chemins au milieu du ressac.",
      { signal: "ARDOISE", next: "cove-stretcher", answer: order(["blue", "white", "amber"], [
        option("amber", "Lanterne ambrée"), option("white", "Lanterne blanche"), option("blue", "Lanterne bleue")
      ], "Baliser le refuge"),
      radio: [note("Ruban noué sur la porte", "Code de passage demandé par Leïla : ARDOISE. Le registre du refuge associe des couleurs à chaque mot.")],
      navigation: [note("Registre des feux", "CALCAIRE : blanc, ambre, bleu. ARDOISE : bleu, blanc, ambre. BASALTE : ambre, bleu, blanc."),
        note("Lettre sous le brancard", "« Ils ont refermé le quai avant la fin de la montée. Je garde les noms et la vraie heure. » Lettre de Leïla à son frère.", true)],
      outcome: "Les trois lampes éclairent une civière et des couvertures sèches. Le refuge est prêt." }),
    "cove-stretcher": scene(1, "boatyard", "Le chariot du refuge",
      "Il reste à acheminer le matériel. L’un tient la ligne de guidage depuis la fenêtre et l’autre libère le chariot sous le hangar.",
      { sync: { radio: "Tendre la ligne de guidage", navigation: "Libérer le chariot" }, next: "relay",
      outcome: "Le chariot atteint le refuge. Une porte de service donne sur le tunnel du relais." }),

    "rail-current": scene(1, "rail", "Le poste des aiguilles",
      "Au guichet, le courant embarque deux lignes à la fois. Il reste assez d’énergie pour une seule. Le relais est au bout du trajet réservé aux convois frigorifiques.",
      { signal: "FRET 6", next: "rail-order", answer: pick("west", [
        option("east", "Ligne est"), option("centre", "Ligne centrale"), option("west", "Ligne ouest")
      ], "Alimenter la ligne"),
      radio: [note("Appel du régulateur", "Destination inscrite pour cette nuit : FRET 6. Les rails ont changé de numérotation depuis la tempête de novembre.")],
      navigation: [note("Plan actuel des aiguilles", "Est : fret 9. Centre : voyageurs 6. Ouest : fret 6, vers les chambres froides et le relais.")],
      outcome: "La voie ouest répond. On aperçoit trois wagons et un ordre de départ épinglé à la gare." }),
    "rail-order": scene(1, "platform", "Former le train de secours",
      "Les cuves roulent sur un sol incliné. L’ordre de marche doit respecter le mode de transport des réserves glissées dans le wagon de soin.",
      { signal: "FRAGILE", next: "rail-timetable", answer: order(["motor", "water", "care", "brake"], [
        option("water", "Citerne"), option("brake", "Frein"), option("motor", "Motrice"), option("care", "Wagon de soin")
      ], "Atteler le convoi"),
      radio: [note("Dépêche du préparateur", "Les fioles et le verre du phare voyagent en régime FRAGILE. Le chef de gare a affiché les consignes d’attelage.")],
      navigation: [note("Ordres d’attelage", "Motrice en tête, frein à la queue. En régime FRAGILE, la citerne sépare la motrice du wagon de soin. Sinon, le wagon de soin vient avant la citerne.")],
      outcome: "Les crochets s’emboîtent. Le convoi peut transporter des soins et du courant auxiliaire jusqu’au relais." }),
    "rail-timetable": scene(1, "platform", "La fenêtre de passage",
      "Le créneau de nuit a été gratté sur le tableau. La voie traverse le chenal dans un passage fermé au train suivant. Il vous faut calculer l’arrivée.",
      { signal: "DEPART 2319", compose: true, next: "rail-pump", answer: dial("2331", "Inscrire l’arrivée HHMM"),
      radio: [note("Billet d’expédition", "Heure de départ : 23 h 19. Transmettez DEPART puis l’heure au format HHMM. La gare calculera l’arrivée dans le tunnel.")],
      navigation: [note("Temps de parcours", "Poste ferroviaire → gare : 5 minutes. Gare → passage du relais : 7 minutes."),
        note("Feuillet carbone du service", "L’intendance avait ordonné de retarder le train du quai, puis d’antidater sa sortie. Le feuillet porte son sceau.", true)],
      outcome: "Vous enregistrez 23 h 31. Le tunnel peut recevoir le convoi sur la voie de service." }),
    "rail-pump": scene(1, "pump", "Sous le passage du train",
      "L’eau monte sous la rampe et les roues patinent. Une pompe peut inverser le courant pendant que vous emparez le convoi.",
      { sync: { radio: "Mettre la pompe en marche", navigation: "Engager le frein de rampe" }, next: "relay",
      outcome: "La rampe est dégagée et le wagon de soin atteint la porte du relais." }),

    "ridge-bearing": scene(1, "ridge", "La boussole sous l’orage",
      "Une flèche de peinture sur le rocher indique le nord de l’ancien plan. Il manque la section du sentier dessinée après l’éboulement.",
      { signal: "NORD 2", next: "ridge-weather", answer: pick("east", [option("south", "Sud"), option("west", "Ouest"), option("east", "Est"), option("north", "Nord")], "Suivre le relèvement"),
      radio: [note("Journal de la patrouille", "Relèvement de régularisation : NORD 2. Le chiffre donne le nombre de crans à corriger selon la rose locale.")],
      navigation: [note("Ardoise de la rose locale", "Tournez d’un cran dans le sens horaire par graduation. La rose comporte huit points : N, NE, E, SE, S, SO, O, NO.")],
      outcome: "Le sentier se dessine derrière un mur de soutènement. L’observatoire est encore éclairé." }),
    "ridge-weather": scene(1, "weather", "Deux chiffres de pression",
      "Le barographe est en coupe-vent, à l’abri des fluctuations du mât. Vous devez extrapoler le niveau de la dernière mesure de veille.",
      { signal: "BASE 989", next: "ridge-mirrors", answer: dial("981", "Régler le baromètre en hPa"),
      radio: [note("Bulletin de minuit", "La pression au moment de la mesure de référence était de 989 hPa. L’observatoire a mesuré la baisse depuis lors.")],
      navigation: [note("Bande papier du barographe", "Après le point de référence : baisse de 3 hPa, puis baisse de 5 hPa. La plaque du mât demande la pression actuelle.")],
      outcome: "La rafale tombe un instant. À travers le verre, le mât des guetteurs apparaît." }),
    "ridge-mirrors": scene(1, "mast", "Une lumière derrière la vitre",
      "Trois filtres de signal flottent sur une cordelette. Le manuel distingue la couleur de passage du côté où le guetteur se tient.",
      { signal: "INTERIEUR", next: "ridge-relay", answer: order(["brass", "blue", "clear"], [
        option("clear", "Verre clair"), option("brass", "Verre ocre"), option("blue", "Verre bleu")
      ], "Orienter les filtres"),
      radio: [note("Position des guetteurs", "Le groupe a quitté la plateforme. Il regarde depuis l’INTÉRIEUR du relais, de l’autre côté du système optique.")],
      navigation: [note("Instructions du vitrier", "Vu de l’extérieur : clair, bleu, ocre. Pour les guetteurs placés à l’intérieur, présenter les filtres en ordre inverse."),
        note("Papier coincé dans la monture", "Les guetteurs photographiaient les feux à heure fixe. Sur la dernière photo, le quai est déjà éteint alors que le ferry apparaît encore au large.", true)],
      outcome: "Un éclat répond au mât. Les guetteurs ont ouvert leur passage de service." }),
    "ridge-relay": scene(1, "mast", "Traversée de la passerelle",
      "La passerelle suspendue ne rejoint l’autre rive que si les ancrages travaillent ensemble. Le câble de secours passe encore par le mât.",
      { sync: { radio: "Amarrer le câble haut", navigation: "Tendre l’ancrage bas" }, next: "relay",
      outcome: "La passerelle se stabilise. Les deux postes sont reliés au relais souterrain." }),

    relay: scene(2, "tunnel", "Le relais échange vos voix",
      "Vous laissez derrière vous ce que vous avez sauvé. Dans l’interphone du relais, Leïla appelle par un tube de maintenance. Vos rôles s’inversent : le poste de veille est en face du tunnel.",
      { signal: "PORTE EST", next: "depths", answer: pick("copper", [
        option("steel", "Poignée d’acier"), option("copper", "Poignée de cuivre"), option("wood", "Poignée en bois")
      ], "Ouvrir le passage"),
      radio: [note("Interphone de maintenance", "Leïla indique la porte tournée à l’est. À cette profondeur la boussole ne répond plus, mais le plan distingue les poignées.")],
      navigation: [note("Plan des portes", "Bois : ouest, vers la remise. Acier : nord, vers la conduite condamnée. Cuivre : est, accès aux archives et à la citerne.")],
      outcome: "Derrière la porte, un escalier bifurque entre l’intendance et les conduites. Leïla confirme que le phare a été coupé depuis la terre." }),
    depths: scene(2, "tunnel", "Ce qui reste sous l’île",
      "Une grille laisse passer l’eau d’un côté. De l’autre, la voix arrive par le métal. Leïla vous dit qu’il faut récupérer une trace avant de reprendre l’ascenseur du phare.",
      { answer: choice("Suivre cette piste", currentRoutes, "depths"), exits: { archive: "archive-date", cistern: "cistern-depth" },
      markers: currentRoutes.map(({ id }) => id), instructions: { radio: "Le témoignage et les registres peuvent tous deux expliquer l’ordre. À votre partenaire de choisir.", navigation: "Choisissez l’endroit où chercher une preuve." } }),
    "archive-date": scene(3, "archive", "Le registre qui ne devait pas sortir",
      "L’eau atteint le bas des meubles. Les feuilles portent le jour et le mois, parfois griffonnés dans le titre. Une seule boîte garde les ordres de fermeture d’un soir d’équinoxe.",
      { signal: "VINGT TROIS", next: "archive-film", answer: dial("2309", "Composer la date JJMM"),
      radio: [note("Message de la gardienne", "Cherchez le jour vingt-trois. Le classeur des tempêtes dans la salle d’archives donne le mois de l’incident.")],
      navigation: [note("Correspondance des tempêtes", "Aube, fermeture à l’équinoxe d’automne : septembre. Exercice de la Saint-Jean : juin. Inventaires d’hiver : décembre.")],
      outcome: "La boîte 2309 contient un film de surveillance et la fiche de la personne qui a formulé l’ordre." }),
    "archive-film": scene(3, "archive", "Les photos dans le désordre",
      "La lampe s’éteint par à-coups. Il reste trois vues lisibles. Regardées dans le bon ordre, elles montrent qui savait que le ferry était encore au large.",
      { signal: "AVANT EXTINCTION", next: "witness", answer: order(["departure", "order", "dark"], [
        option("dark", "Feu éteint"), option("departure", "Ferry au large"), option("order", "Ordre signé")
      ], "Reconstituer la séquence"),
      radio: [note("Pochette du film", "La silhouette du ferry est prise avant l’extinction. La fiche de la salle donne les heures des trois images.")],
      navigation: [note("Fiche des tirages", "Ferry photographié à 23 h 42 ; ordre signé à 23 h 46 ; extinction à 23 h 47."),
        note("Original humide avec sceau", "« Extinction avant arrivée du ferry Aube, ordre de l’intendance. » Le sceau correspond au rapport public qui attribuait la panne au vent.", true)],
      outcome: "La suite des images établit que l’ordre a été signé alors que le ferry était toujours en vue." }),
    "cistern-depth": scene(3, "cistern", "La voix au fond de la citerne",
      "Dans une conduite, Leïla tape trois coups. La manivelle est bloquée au repère 0 : le cadran donne la hauteur restante avant le tube d’écoute.",
      { signal: "NIVEAU 8", next: "cistern-valves", answer: dial("5", "Régler la hauteur restante"),
      radio: [note("Repère de Leïla", "Le niveau d’origine était 8. La variation depuis sa dernière mesure est lisible sur la pierre de la citerne.")],
      navigation: [note("Repères dans la pierre", "L’eau a baissé de trois niveaux depuis la dernière mesure. Entrez le niveau actuel au cadran avant de libérer la manivelle.")],
      outcome: "Le tube s’entrouvre. Leïla peut parler, mais une autre conduite siphonne encore l’air jusqu’au chenal." }),
    "cistern-valves": scene(3, "cistern", "Pour que la gardienne puisse parler",
      "Dans le collecteur, les deux manettes font vibrer le tube d’écoute. Il faut mettre la conduite de la voix à l’abri du courant avant de la rouvrir.",
      { signal: "CONDUITE B", next: "witness", answer: order(["isol", "vent", "open"], [
        option("vent", "Ouvrir l’évent"), option("open", "Rouvrir la B"), option("isol", "Isoler la B")
      ], "Rétablir l’écoute"),
      radio: [note("Plan annoté de Leïla", "L’interphone traverse la conduite B. Quand on l’ouvre, il faut respecter l’ordre de remise en service sur la plaque locale.")],
      navigation: [note("Plaque de remise en service", "B : isoler la conduite, ouvrir l’évent pour libérer la pression, puis rouvrir la conduite."),
        note("Ruban de la voix de Leïla", "« J’ai entendu l’ordre d’éteindre alors que le ferry demandait l’autorisation. Ils m’ont demandé d’effacer mon journal. »", true)],
      outcome: "Leïla raconte elle-même comment l’ordre est arrivé. Elle peut gagner le refuge par la galerie maintenant accessible." }),
    witness: scene(3, "refuge", "La gardienne et son carnet",
      "Leïla a le visage de quelqu’un qui attendait que la fréquence réponde depuis des heures. Elle vous confie son carnet et demande votre décision avant que la veille du phare reprenne.",
      { answer: choice("Confirmer votre accord", [
        option("public", "Publier avec son témoignage", "Leïla est prête à parler en son nom. Les preuves peuvent accompagner le signal."),
        option("sealed", "Protéger l’identité de Leïla", "Sceller la déposition et la confier par le canal privé du port.")
      ], "witness"), next: "shoals",
      radio: [note("Dernière page du carnet", "« S’ils trouvent les originaux, demande-leur de garder aussi les copies. Le nom sur les papiers ne vaut rien si personne ne revient pour le lire. »")],
      instructions: { radio: "Lisez la dernière page du carnet. Le poste terrain confirmera la décision.", navigation: "Décidez avec votre partenaire de la façon dont le témoignage sortira de l’île." } }),

    shoals: scene(4, "lighthouse", "Repérer l’Aube dans la baie",
      "Vous retrouvez les commandes du phare et reprenez chacun votre poste d’origine. Trois échos traversent la vitre. Le ferry annonce la hauteur de son tirant d’eau.",
      { signal: "DRAFT 27", compose: true, next: "dispatch", answer: pick("south", [
        option("north", "Rochers du nord"), option("south", "Basse du sud"), option("east", "Ancienne jetée")
      ], "Poser le repère du ferry"),
      radio: [note("Dernier contact du ferry", "Tirant d’eau : 2,7 mètres. Le ferry a touché le seul haut-fond où il lui manque moins d’un demi-mètre d’eau. Le bulletin demande DRAFT puis le tirant d’eau en décimètres (10 dm = 1 m).")],
      navigation: [note("Carte sondée à marée actuelle", "Nord : 1,6 m. Sud : 2,4 m. Jetée est : 4,1 m. Un bateau ne touche que si la profondeur est inférieure à son tirant d’eau.")],
      outcome: "La basse du sud est identifiée. L’Aube peut être guidée jusqu’au bassin ou attendre une vedette dans des eaux plus profondes." }),
    dispatch: scene(4, "lighthouse", "Choisir le secours",
      "Les passagers aperçoivent par à-coups les lumières de l’île. La capitaine attend votre plan. Leïla, au refuge, envoie un dernier bulletin qui confirme que les deux opérations restent possibles.",
      { answer: choice("Engager le sauvetage", dispatch, "rescue"), exits: { basin: "basin-lights", headland: "headland-flags" },
      markers: dispatch.map(({ id }) => id),
      navigation: [note("Ordre du port", "Bassin : alignement des feux du chenal. Pointe : mise à l’eau de la vedette, guidée au mât des guetteurs.")],
      instructions: { radio: "Attendez la décision du poste terrain. Votre route de secours sera inscrite au carnet.", navigation: "Choisissez comment rejoindre les passagers." } }),
    "basin-lights": scene(4, "basin", "Les feux du chenal",
      "À la verticale du bassin, deux bouées ont dérivé. Les quatre feux disponibles permettront de guider le ferry si vous remettez les bons signaux dans l’ordre.",
      { signal: "ENTREE SUD", next: "basin-window", answer: order(["left", "sea", "sea", "dock"], [
        option("sea", "Feu blanc"), option("dock", "Feu vert"), option("left", "Feu rouge")
      ], "Baliser le chenal"),
      radio: [note("La capitaine change de cap", "Elle arrive par l’ENTRÉE SUD. Le secteur n’utilise pas le même ordre de feux que la passe du nord.")],
      navigation: [note("Carte des feux du bassin", "Du large vers le quai, entrée nord : vert, rouge, blanc. Entrée sud : rouge, deux blancs, vert.")],
      outcome: "La capitaine a reconnu le chenal. Elle se prépare à virer vers le bassin." }),
    "basin-window": scene(4, "basin", "Le dernier calcul du quai",
      "La capitaine doit aligner le ferry au bon moment. La cloche du port compte les minutes, mais son mécanisme tourne encore à l’heure ancienne.",
      { signal: "MINUIT 12", next: "roll", answer: dial("0016", "Régler l’heure de guidage HHMM"),
      radio: [note("Heure de l’approche", "Rendez-vous à 00 h 12 sur l’horloge du ferry. La vieille cloche du quai avance ; utilisez la correction locale.")],
      navigation: [note("Plaque de la vieille cloche", "La cloche du quai est en avance de quatre minutes sur la veille du ferry. Entrez l’heure qui s’affichera au quai.")],
      outcome: "Les amarres sont prêtes à 00 h 16 sur la cloche. Il reste à donner le signal du phare." }),
    "headland-flags": scene(4, "headland", "La vedette sur la houle",
      "Quatre falots pivotent sur le mât. La vedette doit retrouver l’Aube sans confondre son signal avec celui des pêcheurs. Le feu du port reste éteint jusqu’au départ.",
      { signal: "AUBE EN VUE", next: "headland-course", answer: order(["short", "long", "short", "long"], [
        option("long", "Ouvrir longtemps"), option("short", "Ouvrir brièvement")
      ], "Coder le départ dans les falots"),
      radio: [note("Veille de la pointe", "Le ferry est en vue. Le carnet de la vedette donne le rythme des falots correspondant à ces mots, différent de la rame de pêche.")],
      navigation: [note("Carnet des appels optiques", "PECHE EN VUE : long, long, court, court. AUBE EN VUE : court, long, court, long.")],
      outcome: "La vedette répond aux falots et quitte l’abri de la pointe." }),
    "headland-course": scene(4, "headland", "Le cap de la vedette",
      "Vous voyez les deux feux de position par les jumelles. La houle repousse la vedette dans les rochers. On vous demande un cap corrigé à tracer au compas.",
      { signal: "CAP 120", next: "roll", answer: dial("105", "Inscrire le cap corrigé"),
      radio: [note("Cap du capitaine de la vedette", "Cap visé : 120 degrés. Votre carte de dérive donne l’écart à corriger avant d’entrer dans la passe.")],
      navigation: [note("Schéma de la dérive", "La houle pousse la vedette de 15 degrés vers les caps plus grands. Donnez au pilote un cap inférieur à 120 degrés d’autant.")],
      outcome: "La vedette vient au 105. Elle est en position pour recevoir le signal final du phare." }),
    roll: scene(5, "lighthouse", "Le dernier appel du manifeste",
      "Le pont arrière a répondu. Avant d’allumer, il faut prévenir les sauveteurs du nombre de personnes qu’il reste à rejoindre. Vous aviez établi le premier compte au quai.",
      { signal: "14 A L ABRI", compose: true, next: "ignite", answer: dial("10", "Indiquer les personnes à rejoindre"),
      radio: [note("Bilan du canot", "Quatorze personnes ont déjà rejoint un abri flottant. Relayez le bilan sous la forme : le nombre, puis A L ABRI.")],
      navigation: [note("Fiche de pointage", "Reprenez dans le carnet le total établi lors de « Ceux qui n’étaient pas sur la liste ». Retirez les personnes que votre partenaire a signalées à l’abri.")],
      outcome: "Dix personnes sont encore à rejoindre. Le poste des secours a préparé dix gilets supplémentaires au point de rendez-vous." }),
    ignite: scene(5, "lighthouse", "Le top du phare",
      "La lentille a hésité. Elle se redresse enfin dans son berceau. Au loin, quelqu’un est monté à la passerelle du ferry avec une lampe et attend que vos deux postes répondent.",
      { sync: { radio: "Donner le top radio", navigation: "Allumer le phare" }, next: "rescued",
      outcome: "Le faisceau traverse le brouillard. Une lampe lui répond. Le port annonce que les 24 personnes sont en sécurité." }),
    rescued: scene(6, "lighthouse", "L’aube derrière le phare",
      "Le jour gagne la baie. Leïla a laissé une place libre entre les dernières pages du carnet. Le rapport de votre équipage y prend place.",
      { kind: "finish" })
  };
}
