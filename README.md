# MORSE / ATELIER

Application sans framework réunissant l'atelier d'entraînement Morse hors ligne existant et une station multijoueur half-duplex en temps réel.

## Démarrage

Node.js 20 ou plus récent est requis (Node.js 24 LTS est utilisé par le `Dockerfile`).

```bash
npm install
npm run dev
```

Ouvrir <http://localhost:3000>. La station réseau se trouve sur <http://localhost:3000/communication.html>, la Course Morse sur <http://localhost:3000/race.html> et le jeu de piste sur <http://localhost:3000/mission.html>.

Autres commandes :

```bash
npm start     # serveur sans surveillance des fichiers
npm test      # tests unitaires et intégration Socket.IO
```

L'atelier `index.html` reste utilisable directement depuis le dossier du projet, sans serveur et sans réseau. Les exercices et les historiques utilisent la clé locale `morse-training-v1`. Chaque page enregistre sa propre tonalité, son volume et l’état du son sous une clé `morse-audio-page-*`.

Le catalogue intégré à l’Atelier contient 12 678 mots français de 2 à 10 lettres. Il conserve les mots d’origine et ajoute les lemmes de [Lexique 3.83](https://openlexicon.fr/datasets-info/Lexique383/README-Lexique.html) de Boris New et Christophe Pallier dont la fréquence atteint 1 occurrence par million dans les livres ou les sous-titres. Les entrées ont été normalisées de A à Z et dédoublonnées. Seul ce catalogue adapté est sous licence [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.fr).

Les exercices **Un mot** mélangent aussi 672 indicatifs radioamateurs d’entraînement au vocabulaire de 4 à 6 caractères. Les indicatifs sont générés à partir de préfixes et de suffixes d’exercice. L’option **Lettres et chiffres (A–Z, 0–9)** rend toutes les cibles disponibles. Les répertoires progressifs et personnalisés filtrent les indicatifs comme les mots.

Le fond réseau est partagé par les quatre pages. Le tag `version-1` conserve le site tel qu’il était avant l’ajout de ce fond et des transitions de navigation.

### Clé Morse à deux palettes

Une clé avec interface USB intégrée se branche directement à l’ordinateur. Pour un modèle passif à jack, utilisez un adaptateur USB pour manipulateur CW comme l’interface [VBand](https://hamradio.solutions/vband/).

Dans **Réglages → Clé Morse USB**, sélectionnez **Tester les contacts** et pressez les deux palettes. Si le test indique « clic souris », cochez **La clé envoie des clics souris** et placez le pointeur sur le KEY. Un clic gauche produit un point et un clic droit produit un trait. Si le test indique « clavier », donnez le focus au KEY avec Tab. Le site accepte Ctrl gauche/droit et les positions de touches `BracketLeft`/`BracketRight`. Dans les deux cas, cochez **Activer les deux palettes**. La cadence suit le réglage de la page ou de la partie. Utilisez **Inverser point et trait** si les deux côtés sont inversés.


## Architecture

- `index.html` : les trois modes d'entraînement autonomes d'origine ; seul un lien vers la station a été ajouté.
- `communication.html`, `communication.css`, `communication.js` : poste opérateur natif, capture du KEY et Web Audio.
- `race.html`, `race.css`, `race.js` : interface de jeu séparée et gestion du salon.
- `live-key.js` : saisie et audio du KEY partagés par la radio et le jeu.
- `server/app.js` : Express, en-têtes de sécurité et liste fermée des fichiers web servis.
- `server/realtime.js` : stations, validation du protocole Socket.IO, séquences, débit et coordination des modules.
- `server/channel-manager.js` : canaux en mémoire, codes privés hachés, présence et verrou half-duplex atomique.
- `server/transmission-session.js` : cycle de vie d'une émission, temporisations, appui maximal et libération forcée.
- `server/morse-engine.js` et `server/morse-alphabet.js` : interprétation autoritaire, précision et vitesse effective, sans dépendance graphique.
- `server/protocol.js` : validation stricte des payloads.
- `test/` : tests du moteur, du réseau et contrôles statiques de non-régression de l'atelier.

Express sert les pages et leurs ressources client depuis une liste explicite. Les fichiers `.env`, tests et configuration restent sur le serveur.

## Protocole réseau

### Client vers serveur

| Événement | Payload accepté | Rôle |
| --- | --- | --- |
| `station:join` | `{ callsign }` | Enregistre l'indicatif puis rejoint `general`. |
| `station:leave` | aucun | Quitte la station et libère son émission. |
| `station:settings` | `{ wpm }` | Règle 5–40 WPM, sauf pendant une émission. |
| `station:ping` | accusé Socket.IO | Mesure locale du RTT, sans donnée métier. |
| `channel:create` | `{ name, private, code }` | Crée et rejoint un canal public ou privé. |
| `channel:join` | `{ channelId, code }` | Rejoint un canal autorisé. |
| `channel:leave` | aucun | Revient au canal général. |
| `key:state` | `{ state, timestamp, sequence, sessionId }` | Transmet exclusivement un changement brut du KEY. |

`state` vaut exactement `0` ou `1`, `timestamp` vient de `performance.now()`, `sequence` croît dans la connexion et `sessionId` est généré par le serveur. Toute propriété supplémentaire est refusée : texte, caractère, point/trait, durée, station et canal ne peuvent pas être injectés dans un événement KEY. Socket.IO garantit l'ordre de transport ; le serveur détecte malgré tout doublons, trous et anciennes sessions. Une reconnexion crée une session neuve et le client n'émet jamais de KEY lorsqu'il est déconnecté.

### Serveur vers client

| Événement | Rôle |
| --- | --- |
| `station:session`, `station:joined`, `station:list` | Identité serveur, état d'inscription et présence du canal. |
| `channel:list`, `channel:status` | Canaux disponibles et détenteur courant du canal. |
| `transmission:start`, `transmission:end` | Bornes d'une émission et bilan final. |
| `signal:state` | États bruts relayés aux autres stations pour l'audio immédiat. |
| `signal:pulse` | Durée et classification d'une impulsion. `gapBefore` indique le silence précédent avec `duration` en ms et `kind` (`signal`, `letter`, `word`), ou vaut `null` au premier appui. |
| `signal:decoded` | Morse, texte, précision et WPM calculés par le serveur. |
| `protocol:error` | Code stable et explication d'un rejet. |

Le serveur ne reprend jamais l'identité ou le canal depuis `key:state` : il utilise uniquement la connexion Socket.IO. Les rooms isolent les canaux. Le premier appui valide acquiert le canal ; le verrou est gardé au moins 2 secondes d'inactivité, et davantage aux faibles WPM. Un appui de plus de 5 secondes, une émission de plus de 2 minutes ou 1 000 impulsions, un changement de canal ou une déconnexion force l'arrêt et la libération.

Le moteur prend `1200 / WPM` comme unité. Ses seuils tolérants sont configurables dans `MorseEngine`. Les échéances de lettre ajoutent une grâce réseau ; les durées sont tirées de l'horloge monotone cliente mais comparées aux intervalles de réception serveur avant acceptation.

## Audio et utilisation

Le sidetone local démarre avec le geste de l'opérateur. Les autres stations reçoivent les états en direct et les programment dans Web Audio avec un tampon anti-gigue réglable, en conservant les intervalles horodatés. L'émetteur est exclu du relais audio pour éviter une double lecture. Utiliser le bouton « Activer la réception audio » si le navigateur bloque l'autoplay.

La chronologie RX distingue les points, les traits et les silences. Les séparations de lettres et de mots sont marquées « Lettre » et « Mot ». Dans **Réglages → Apparence de la station**, vous pouvez modifier la palette, le fond, la densité des panneaux, la hauteur du KEY et la taille de la chronologie. Vous pouvez aussi afficher les durées, choisir le décodage visible et masquer les mesures RX ou le journal. Ces préférences restent disponibles après rechargement, et le bouton de réinitialisation rétablit l'affichage par défaut.

Le mode « Écoute réelle » masque la chronologie, le Morse et le texte du RX ainsi que les messages du journal. Le journal est limité à 100 transmissions, la chronologie à 100 impulsions, et toutes les valeurs distantes sont insérées avec `textContent`.

### Course Morse

Ouvrez **Course Morse** depuis l’atelier ou la station. Entrez chacun un indicatif, choisissez le même canal dans **Salon** puis cliquez sur **Rejoindre la course**. À partir de deux joueurs, choisissez une lettre, un mot court, moyen ou long, ou une phrase. Après trois secondes de décompte, le serveur révèle la même cible à tous.

Maintenez Espace ou le bouton KEY pour envoyer. Vos points, traits et silences s’affichent dans la même chronologie que sur la station. Les joueurs émettent en parallèle. Le serveur compare le décodage complet, espaces inclus, et valide le premier essai correct dans les deux minutes. **Effacer l’essai** permet de recommencer pendant la manche. Les victoires restent visibles tant que les joueurs sont dans le salon. Le lien **Station en direct** permet de revenir à la radio.

Les cibles sont définies dans `server/race-prompts.js`. Elles couvrent l’alphabet, trois longueurs de mots et des phrases sans accents. Chaque niveau évite les répétitions dans le salon tant qu’il reste des cibles inédites.

Les contrôles Socket.IO du jeu sont `race:join`, `race:leave`, `race:start` avec `{ level }`, `race:reset` et `race:key`. Ce dernier reçoit les mêmes états bruts que `key:state`, avec la même séquence de session. Le serveur diffuse `race:state` sur le canal et envoie `race:progress` et `race:pulse` uniquement au joueur concerné.

### Jeu de piste, appels et messages

Dans **Mission**, l’hôte ouvre la campagne coopérative **L’île des voix perdues** et partage le lien ou le code à six caractères. L’autre joueur peut le saisir depuis **Rejoindre avec un code**. La radio relaie la balise et les données de son poste au KEY. Le navigateur examine les pièces sur le terrain et interprète les messages pour ouvrir des passages, régler des instruments et organiser le sauvetage. Les deux joueurs échangent leurs rôles au relais. Les chemins choisis et les preuves recueillies influencent l’épilogue. Le carnet conserve les avancées et les documents consultés. Le mode guidé affiche les transcriptions. La console permet à l’hôte de régler la vitesse commune avant d’ouvrir l’expédition. La mission se met en pause lors d’une déconnexion.

Dans **Station**, les boutons **Appeler** et **Demander la parole** sont liés au canal actif. Sélectionnez une impulsion ou un silence dans le RX pour voir la mesure et l’écouter à demi-vitesse.

Dans **Messages Morse**, partagez votre lien de boîte avec vos correspondants. La boîte accepte 20 messages, chacun conservé jusqu’à sept jours. La configuration par défaut garde les messages en mémoire. Pour les conserver au redémarrage, renseignez `MORSE_MAILBOX_FILE` avec un chemin sur un volume persistant accessible en écriture. Un **lien de lecture** transporte directement l’enregistrement et reste utilisable après un redémarrage.

## Essai à deux fenêtres ou deux appareils

1. Lancer `npm run dev`, puis ouvrir deux fenêtres sur `http://localhost:3000/communication.html`.
2. Saisir deux indicatifs différents. Les deux stations rejoignent le canal général.
3. Maintenir le bouton KEY ou la barre Espace dans une fenêtre. L'autre doit entendre le signal immédiatement et recevoir le décodage serveur après les silences Morse.
4. Pour vérifier l'isolation, créer un canal, n'y faire entrer qu'une fenêtre et émettre : la fenêtre restée sur `general` ne doit rien recevoir.
5. Pour deux appareils du même réseau, relever l'adresse IPv4 de la machine serveur et ouvrir `http://ADRESSE_IP:3000/communication.html`. Le pare-feu doit autoriser TCP 3000. Certains navigateurs restreignent Web Audio sur HTTP hors `localhost`; pour un usage durable, employer HTTPS.

## Configuration et déploiement

Copier si nécessaire `.env.example` vers `.env`. `HOST=0.0.0.0` permet l'accès réseau local, `PORT` vaut 3000 par défaut, et `ALLOWED_ORIGINS` accepte une liste d'origines séparées par des virgules.

Docker :

```bash
docker build -t morse-atelier .
docker run --rm -p 3000:3000 morse-atelier
```

En production, placer l'application derrière un reverse proxy HTTPS qui transmet les mises à niveau WebSocket, par exemple avec Nginx :

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

## Limites de la V1

- Stations, canaux et journal du navigateur sont volatils ; un redémarrage serveur les efface.
- Il n'y a ni comptes, ni modération persistante, ni fonctionnement multi-instance. Un partage entre plusieurs processus demanderait un adaptateur Socket.IO et un stockage communs.
- Le code privé protège l'accès courant mais n'est pas une authentification utilisateur.
- La qualité audio reste tributaire de l'ordonnancement Web Audio, du réseau et des restrictions d'autoplay.
- Le test de non-régression de l'atelier vérifie sa structure et ses hooks critiques ; il ne remplace pas une campagne navigateur complète sur tous les moteurs.
