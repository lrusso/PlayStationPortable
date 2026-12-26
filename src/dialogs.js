  // Core/Dialog/PSPDialog.cpp, Core/Dialog/PSPMsgDialog.cpp,
  // Core/Dialog/PSPOskDialog.cpp, Core/Dialog/PSPOskConstants.cpp,
  // Core/Dialog/PSPNetconfDialog.cpp, Core/Dialog/PSPGamedataInstallDialog.cpp,
  // Core/Dialog/PSPPlaceholderDialog.cpp, Core/Dialog/PSPScreenshotDialog.cpp,
  // Core/Dialog/PSPNpSigninDialog.cpp, Core/Dialog/PSPHtmlViewerDialog.cpp:
  // the dialogs of the system that the games open. That of the saves is in
  // savedata.js, and who opens and closes them (sceUtility.cpp) in utility.js.
  //
  // JS: the request of a dialog that the C++ copies to a struct is a copy of
  // its bytes here (dialog_CopyRequest), read by the offsets of the struct.
  // Left out: the sounds of the menu, which PPSSPP plays in its interface, and
  // the input box of the system for the keyboard, since the on-screen keyboard
  // takes the keys of the computer itself (__UtilityOskKey).
  // The characters out of ASCII are escaped, so that the texts and the keyboards
  // don't depend on the charset of the page.

  var SCE_UTILITY_DIALOG_RESULT_SUCCESS = 0
  var SCE_UTILITY_DIALOG_RESULT_CANCEL = 1
  var SCE_UTILITY_DIALOG_RESULT_ABORT = 2

  // struct pspUtilityDialogCommon, 48 bytes: the index of each word.
  var DIALOG_COMMON_SIZE = 48
  var DIALOG_size = 0
  var DIALOG_language = 1
  var DIALOG_buttonSwap = 2 // Set to 1 for X/O button swap
  var DIALOG_graphicsThread = 3 // Graphics thread priority
  var DIALOG_accessThread = 4 // Access/fileio thread priority (SceJobThread)
  var DIALOG_fontThread = 5
  var DIALOG_soundThread = 6
  var DIALOG_result = 7

  // enum DialogStatus
  var SCE_UTILITY_STATUS_NONE = 0
  var SCE_UTILITY_STATUS_INITIALIZE = 1
  var SCE_UTILITY_STATUS_RUNNING = 2
  var SCE_UTILITY_STATUS_FINISHED = 3
  var SCE_UTILITY_STATUS_SHUTDOWN = 4
  var SCE_UTILITY_STATUS_SCREENSHOT_UNKNOWN = 5

  // enum DialogStockButton
  var DS_BUTTON_NONE = 0x00
  var DS_BUTTON_OK = 0x01
  var DS_BUTTON_CANCEL = 0x02
  var DS_BUTTON_BOTH = 0x03

  // The texts, from assets/lang of PPSSPP: English, French, Spanish, German,
  // Italian and Portuguese. The other languages of a PSP are left out: they get
  // English.
  var dialog_texts = {
    Back: [
      "Back",
      "Retour",
      "Atr\u00e1s",
      "Zur\u00fcck",
      "Indietro",
      "Voltar",
    ],
    Cancel: [
      "Cancel",
      "Annuler",
      "Cancelar",
      "Abbrechen",
      "Annulla",
      "Cancelar",
    ],
    "Confirm Save": [
      "Do you want to save this data?",
      "Voulez-vous sauvegarder les donn\u00e9es ?",
      "\u00bfDeseas guardar estos datos?",
      "Willst du diese Daten speichern?",
      "Vuoi salvare questi dati?",
      "Queres guardar estes dados?",
    ],
    "Confirm Overwrite": [
      "Do you want to overwrite the data?",
      "Voulez-vous \u00e9craser les donn\u00e9es ?",
      "\u00bfQuieres sobreescribir los datos?",
      "Willst du die Daten \u00fcberschreiben?",
      "Vuoi sovrascrivere i dati?",
      "Queres sobrescrever os dados?",
    ],
    ConfirmLoad: [
      "Load this data?",
      "Charger ces donn\u00e9es ?",
      "\u00bfDeseas cargar estos datos guardados?",
      "Diese Daten laden?",
      "Caricare questi dati?",
      "Carregar estes dados?",
    ],
    "Corrupted Data": [
      "Corrupted data",
      "Donn\u00e9es corrompues",
      "Datos corruptos",
      "Besch\u00e4digte Daten",
      "Dati corrotti",
      "Dados corrompidos",
    ],
    Delete: [
      "Delete",
      "Supprimer",
      "Eliminar",
      "L\u00f6schen",
      "Elimina",
      "Eliminar",
    ],
    "Delete completed": [
      "Delete completed.",
      "Suppression termin\u00e9e.",
      "Eliminado completado.",
      "L\u00f6schen abgeschlossen",
      "Eliminazione completata.",
      "Elimina\u00e7\u00e3o completa.",
    ],
    DeleteConfirm: [
      "This save data will be deleted. Are you sure you want to continue?",
      "Cette sauvegarde va \u00eatre supprim\u00e9e. \u00cates-vous s\u00fbr de vouloir continuer ?",
      "Estos datos guardados se eliminar\u00e1n. \u00bfEst\u00e1s seguro de que desea continuar?",
      "Diese Speicherdaten werden gel\u00f6scht. Willst du wirklich fortfahren?",
      "Questo salvataggio sar\u00e0 eliminato. Si \u00e8 sicuri di voler continuare?",
      "Estes dados salvos ser\u00e3o eliminados. Tens a certeza que queres continuar?",
    ],
    DeleteFailed: [
      "Unable to delete data.",
      "Suppression impossible.",
      "No se pueden eliminar los datos.",
      "Daten konnten nicht gel\u00f6scht werden",
      "Impossibile cancellare i dati.",
      "N\u00e3o foi poss\u00edvel eliminar os dados.",
    ],
    Deleting: [
      "Deleting\nPlease wait...",
      "Suppression\nVeuillez patienter...",
      "Eliminando\nPor favor, espera un momento...",
      "L\u00f6schen\nBitte warten...",
      "Cancellazione in corso.\nAttendere, prego...",
      "A eliminar\nPor favor espere...",
    ],
    Enter: [
      "Enter",
      "Entrer",
      "Aceptar",
      "Eingabe",
      "Invio",
      "Inserir",
    ],
    Finish: [
      "Finish",
      "Terminer",
      "Terminar",
      "Fertig",
      "Fine",
      "Concluir",
    ],
    "Installing...": [
      "Installing...",
      "Installation...",
      "Instalando...",
      "Installieren...",
      "Installazione in corso...",
      "A instalar...",
    ],
    Load: [
      "Load",
      "Charger",
      "Cargar",
      "Laden",
      "Carica",
      "Carregar",
    ],
    "Load completed": [
      "Load completed.",
      "Chargement termin\u00e9.",
      "Carga completada.",
      "Laden abgeschlossen",
      "Caricamento completato.",
      "Carregamento completo.",
    ],
    Loading: [
      "Loading\nPlease Wait...",
      "Chargement\nVeuillez patienter...",
      "Cargando\nPor favor, espera un momento...",
      "Laden\nBitte warten...",
      "Caricamento in corso.\nAttendere, prego...",
      "A carregar\nPor favor espere...",
    ],
    LoadingFailed: [
      "Unable to load data.",
      "Chargement impossible.",
      "No se pueden cargar los datos.",
      "Daten konnten nicht geladen werden",
      "Impossibile caricare i dati.",
      "N\u00e3o foi poss\u00edvel carregar os dados.",
    ],
    "NEW DATA": [
      "NEW DATA",
      "NOUVELLES DONN\u00c9ES",
      "NUEVOS DATOS",
      "NEUE DATEN",
      "NUOVI DATI",
      "NOVOS DADOS",
    ],
    No: [
      "No",
      "Non",
      "No",
      "Nein",
      "No",
      "N\u00e3o",
    ],
    OK: [
      "OK",
      "OK",
      "Aceptar",
      "OK",
      "OK",
      "Ok",
    ],
    Save: [
      "Save",
      "Sauvegarder",
      "Guardar",
      "Speichern",
      "Salva",
      "Salvar",
    ],
    "Save completed": [
      "Save completed.",
      "Sauvegarde termin\u00e9e.",
      "Datos guardados.",
      "Speichern abgeschlossen",
      "Salvataggio Completato.",
      "Salvamento completo.",
    ],
    Saving: [
      "Saving\nPlease wait...",
      "Sauvegarde\nVeuillez patienter...",
      "Guardando\nPor favor, espera un momento...",
      "Speichern\nBitte warten...",
      "Salvataggio in corso.\nAttendere, prego...",
      "A salvar\nPor favor espere...",
    ],
    SavingFailed: [
      "Unable to save data.",
      "Sauvegarde impossible.",
      "No se pueden guardar los datos.",
      "Daten konnten nicht gespeichert werden",
      "Impossibile salvare i dati.",
      "N\u00e3o foi poss\u00edvel salvar os dados.",
    ],
    Select: [
      "Select",
      "S\u00e9lectionner",
      "Seleccionar",
      "Ausw\u00e4hlen",
      "Seleziona",
      "Selecionar",
    ],
    Shift: [
      "Shift",
      "Majuscule",
      "Alternar",
      "Umschalt",
      "Maiuscolo",
      "Shift",
    ],
    Space: [
      "Space",
      "Espace",
      "Espacio",
      "Leertaste",
      "Spazio",
      "Espa\u00e7o",
    ],
    "There is no data": [
      "There is no data.",
      "Aucune donn\u00e9e trouv\u00e9e.",
      "No hay datos.",
      "Keine Daten vorhanden",
      "Non ci sono dati.",
      "N\u00e3o existem dados.",
    ],
    Yes: [
      "Yes",
      "Oui",
      "S\u00ed",
      "Ja",
      "S\u00ec",
      "Sim",
    ],
    "Network Connection": [
      "Network Connection",
      "Connexion r\u00e9seau",
      "Conexi\u00f3n de red",
      "Netzwerkverbindung",
      "Connessione di Rete",
      "Conex\u00e3o de rede",
    ],
    "Channel:": [
      "Channel:",
      "Canal :",
      "Canal:",
      "Kanal:",
      "Canale:",
      "Canal:",
    ],
    ConnectingAP: [
      "Connecting to the access point.\nPlease wait...",
      "Connexion au point d'acc\u00e8s\nVeuillez patienter...",
      "Conectando al punto de acceso.\nPor favor, espera...",
      "Verbindung mit dem Zugangspunkt herstellen.\nBitte warten...",
      "Connessione in corso al punto di accesso.\nAttendere, prego...",
      "A conectar ao ponto de acesso.\nPor favor espere...",
    ],
    ConnectingPleaseWait: [
      "Connecting.\nPlease wait...",
      "Connexion en cours\nVeuillez patienter...",
      "Conectando.\nPor favor, espera...",
      "Verbindung wird hergestellt.\nBitte warten...",
      "Connessione in corso.\nAttendere, prego...",
      "A conectar.\nPor favor espere...",
    ],
    ConnectionName: [
      "Connection name",
      "Nom de la connexion",
      "Nombre de la conexi\u00f3n",
      "Verbindungsname",
      "Nome connessione",
      "Nome da conex\u00e3o",
    ],
    InternalError: [
      "An internal error has occurred.",
      "Une erreur interne est survenue.",
      "Ha ocurrido un error interno.",
      "Es ist ein interner Fehler aufgetreten",
      "\u00c8 avvenuto un errore interno.",
      "Ocorreu um erro interno.",
    ],
    ObtainingIP: [
      "Obtaining IP address.\nPlease wait...",
      "Obtention de l'adresse IP\nVeuillez patienter...",
      "Obteniendo direcci\u00f3n IP.\nPor favor, espera...",
      "Beziehen der IP-Adresse.\nBitte warten...",
      "Cerco di ottenere l'indirizzo IP.\nAttendere, prego...",
      "A obter o endere\u00e7o IP.\nPor favor espere...",
    ],
    PleaseWait: [
      "Please wait...",
      "Veuillez patienter...",
      "Por favor, espera...",
      "Bitte warten...",
      "Attendere...",
      "Aguarde...",
    ],
    "Sign In": [
      "Sign In",
      "Connexion",
      "Iniciar sesi\u00f3n",
      "Anmelden",
      "Accedi",
      "Iniciar sess\u00e3o",
    ],
    SigninPleaseWait: [
      "Signing in...\nPlease wait.",
      "Connexion en cours...\nVeuillez patienter.",
      "Iniciando sesi\u00f3n...\nPor favor, espera.",
      "Anmeldung l\u00e4uft...\nBitte warten.",
      "Accesso in corso...\nAttendere.",
      "A iniciar sess\u00e3o...\nAguarde.",
    ],
    "Open in browser": [
      "Open in browser",
      "Ouvrir dans le navigateur",
      "Abrir en el navegador",
      "Im Browser \u00f6ffnen",
      "Apri nel browser",
      "Abrir no navegador",
    ],
    "The game wants to open a web page:": [
      "The game wants to open a web page:",
      "Le jeu veut ouvrir une page web :",
      "El juego quiere abrir una p\u00e1gina web:",
      "Das Spiel m\u00f6chte eine Webseite \u00f6ffnen:",
      "Il gioco vuole aprire una pagina web:",
      "O jogo quer abrir uma p\u00e1gina web:",
    ],
    "The game wants to open a web page, but gave no address.": [
      "The game wants to open a web page, but gave no address.",
      "Le jeu veut ouvrir une page web, mais n'a fourni aucune adresse.",
      "El juego quiere abrir una p\u00e1gina web, pero no ha indicado ninguna direcci\u00f3n.",
      "Das Spiel m\u00f6chte eine Webseite \u00f6ffnen, hat aber keine Adresse angegeben.",
      "Il gioco vuole aprire una pagina web, ma non ha fornito alcun indirizzo.",
      "O jogo quer abrir uma p\u00e1gina web, mas n\u00e3o indicou nenhum endere\u00e7o.",
    ],
    MsgErrorCode: [
      "Error code:",
      "Code d'erreur :",
      "C\u00f3digo de error:",
      "Fehler-Code:",
      "Codice errore:",
      "C\u00f3digo de erro:",
    ],
    MsgErrorSavedataDataBroken: [
      "Save data was corrupt.",
      "La sauvegarde est corrompue.",
      "Los datos de guardado est\u00e1n da\u00f1ados.",
      "Speicherdaten waren korrupt",
      "Dati del salvataggio corrotti.",
      "Os dados salvos estavam corrompidos.",
    ],
    MsgErrorSavedataMSFull: [
      "Memory Stick full. Check your storage space.",
      "La Memory Stick est pleine. V\u00e9rifier l'espace de stockage.",
      "Memory Stick llena. Comprueba tu espacio de almacenamiento.",
      "Memory Stick voll. \u00dcberpr\u00fcfe deinen Speicherplatz.",
      "Memory Stick piena. Controllare lo spazio a disposizione.",
      "Cart\u00e3o de mem\u00f3ria cheio. Verifica o teu espa\u00e7o de armazenamento.",
    ],
    MsgErrorSavedataNoData: [
      "Warning: no save data was found.",
      "Avertissement : Aucune sauvegarde trouv\u00e9e.",
      "AVISO: No se encontraron datos guardados.",
      "Warnung: Keine Speicherdaten wurden gefunden",
      "Attenzione: dati del salvataggio non trovati.",
      "Aviso: N\u00e3o foram encontrados dados salvos.",
    ],
    MsgErrorSavedataNoMS: [
      "Memory Stick not inserted.",
      "Memory Stick non ins\u00e9r\u00e9e.",
      "Memory Stick no insertada.",
      "Memory Stick nicht eingelegt",
      "Memory Stick non inserita.",
      "Cart\u00e3o de mem\u00f3ria n\u00e3o inserido.",
    ],
    WirelessSwitchOffError: [
      "A connection error has occurred.\nThe Wireless switch on the PSP system is off (network is disabled).",
      "Une erreur de connexion s'est produite.\nLe commutateur sans fil de la PSP est d\u00e9sactiv\u00e9 (le r\u00e9seau est d\u00e9sactiv\u00e9).",
      "Se ha producido un error de conexi\u00f3n.\nEl interruptor de conexi\u00f3n inal\u00e1mbrica de la PSP est\u00e1 apagado (la red est\u00e1 desactivada).",
      "Ein Verbindungsfehler ist aufgetreten.\nDer Kabellos-Schalter am PSP-System ist aus (Netzwerk ist deaktiviert)",
      "Si \u00e8 verificato un errore di connessione.\nL'interruttore Wireless sul sistema PSP \u00e8 spento (la rete \u00e8 disabilitata).",
      "Ocorreu um erro de conex\u00e3o. O interruptor WLAN da PSP est\u00e1 desativado (rede est\u00e1 desativada).",
    ],
  }

  // GetI18NCategory(I18NCat::DIALOG)->T(key, default), in the language of
  // g_Config.iLanguage.
  function dialog_T(key, text) {
    var entry = dialog_texts[key]
    var column = 0
    if (!entry) {
      return text === undefined ? key : text
    }
    switch (GetPSPLanguage()) {
      case PSP_SYSTEMPARAM_LANGUAGE_FRENCH:
        column = 1
        break
      case PSP_SYSTEMPARAM_LANGUAGE_SPANISH:
        column = 2
        break
      case PSP_SYSTEMPARAM_LANGUAGE_GERMAN:
        column = 3
        break
      case PSP_SYSTEMPARAM_LANGUAGE_ITALIAN:
        column = 4
        break
      case PSP_SYSTEMPARAM_LANGUAGE_PORTUGUESE:
        column = 5
        break
    }
    return entry[column]
  }

  function dialog_Extend(Child, Parent) {
    Child.prototype = Object.create(Parent.prototype)
    Child.prototype.constructor = Child
  }

  // A copy of size bytes at an address, in a struct of total bytes: { U8, S32 }.
  function dialog_CopyRequest(address, size, total) {
    var buffer = new ArrayBuffer((total + 7) & ~7)
    var request = { U8: new Uint8Array(buffer), S32: new Int32Array(buffer) }
    if (address) {
      request.U8.set(Memory_GetBytes(address, Math.min(size, total)))
    }
    return request
  }

  // StringViewFromFixedSizeField
  function dialog_FixedString(bytes, offset, size) {
    var end = offset
    while (end < offset + size && bytes[end]) {
      end++
    }
    return utf8Decode(bytes, offset, end)
  }

  // What the dialogs test to give more room to Asian texts.
  // UTF8StringNonASCIICount(text) >= text.size() / 4, and text.size() > 12
  function dialog_TextKind(text) {
    var count = 0
    var size = 0
    var i
    var c
    for (i = 0; i < text.length; i++) {
      c = text.charCodeAt(i)
      if (c < 0x80) {
        size++
      } else {
        size += c < 0x800 ? 2 : c >= 0xd800 && c < 0xe000 ? 2 : 3
        if (c < 0xdc00 || c >= 0xe000) {
          count++
        }
      }
    }
    return { nonASCII: count >= Math.floor(size / 4), big: size > 12 }
  }

  // --- Core/Dialog/PSPDialog.cpp ---

  // In seconds. On a PSP, dialog animations advance by animSpeed frames per
  // Update and take about this long.
  var DIALOG_FADE_TIME = 0.2
  var DIALOG_FONT_SCALE = 0.55

  function PSPDialog(type) {
    this.dialogType_ = type
    this.status = SCE_UTILITY_STATUS_NONE
    this.pendingStatus = SCE_UTILITY_STATUS_NONE
    this.pendingStatusTicks = 0
    this.volatileLocked_ = false

    this.lastButtons = 0
    this.buttons = 0

    this.fadeTimer = 0
    this.isFading = false
    this.fadeIn = false
    this.fadeValue = 0

    this.okButtonImg = "I_CIRCLE"
    this.cancelButtonImg = "I_CROSS"
    this.okButtonFlag = 0
    this.cancelButtonFlag = 0

    // DisplayMessage2 variables
    this.yesnoChoice = 0
    this.scrollPos_ = 0
    this.held_ = {} // button: frames, of IsButtonHeld
  }

  PSPDialog.prototype.DialogType = function () {
    return this.dialogType_
  }

  PSPDialog.prototype.ReadStatus = function () {
    return this.status
  }

  // The words of the pspUtilityDialogCommon of the request, or null.
  PSPDialog.prototype.GetCommonParam = function () {
    return null
  }

  PSPDialog.prototype.UseAutoStatus = function () {
    return false
  }

  // Whether the dialog holds volatile memory while running.
  PSPDialog.prototype.LocksVolatileMemory = function () {
    return true
  }

  PSPDialog.prototype.InitCommon = function () {
    var common
    this.UpdateCommon()
    common = this.GetCommonParam()
    if (common && common[DIALOG_language] !== GetPSPLanguage()) {
      WARN_LOG(
        "sceUtility",
        "Game requested language %d, ignoring and using user language",
        common[DIALOG_language]
      )
    }
  }

  PSPDialog.prototype.UpdateCommon = function () {
    var common = this.GetCommonParam()
    this.okButtonImg = "I_CIRCLE"
    this.cancelButtonImg = "I_CROSS"
    this.okButtonFlag = CTRL_CIRCLE
    this.cancelButtonFlag = CTRL_CROSS
    if (common && common[DIALOG_buttonSwap] === 1) {
      this.okButtonImg = "I_CROSS"
      this.cancelButtonImg = "I_CIRCLE"
      this.okButtonFlag = CTRL_CROSS
      this.cancelButtonFlag = CTRL_CIRCLE
    }
  }

  PSPDialog.prototype.UpdatePendingStatus = function () {
    var changeAllowed = true
    if (
      this.pendingStatusTicks !== 0 &&
      CoreTiming_GetTicks() >= this.pendingStatusTicks
    ) {
      if (
        this.pendingStatus === SCE_UTILITY_STATUS_NONE &&
        this.status === SCE_UTILITY_STATUS_SHUTDOWN
      ) {
        this.FinishVolatile()
      } else if (
        this.pendingStatus === SCE_UTILITY_STATUS_RUNNING &&
        this.status === SCE_UTILITY_STATUS_INITIALIZE
      ) {
        if (!this.volatileLocked_ && this.LocksVolatileMemory()) {
          this.volatileLocked_ = KernelVolatileMemLock(0, 0, 0) === 0
          changeAllowed = this.volatileLocked_
        }
      }
      if (changeAllowed) {
        this.status = this.pendingStatus
        this.pendingStatusTicks = 0
      }
    }
  }

  PSPDialog.prototype.GetStatus = function () {
    var retval
    this.UpdatePendingStatus()

    retval = this.status
    if (this.UseAutoStatus()) {
      if (this.status === SCE_UTILITY_STATUS_SHUTDOWN) {
        this.FinishVolatile()
        this.status = SCE_UTILITY_STATUS_NONE
      }
      if (this.status === SCE_UTILITY_STATUS_INITIALIZE) {
        this.status = SCE_UTILITY_STATUS_RUNNING
      }
    }
    return retval
  }

  // Whether it keeps another dialog from starting. Applies a status change
  // that's due, but unlike GetStatus doesn't use up the one-time reports of
  // auto status dialogs.
  PSPDialog.prototype.IsBusy = function () {
    this.UpdatePendingStatus()
    // An auto status dialog in SHUTDOWN is only waiting for the game to see that
    // (FinishAutoShutdown).
    if (this.status === SCE_UTILITY_STATUS_SHUTDOWN && this.UseAutoStatus()) {
      return false
    }
    return this.status !== SCE_UTILITY_STATUS_NONE
  }

  // An auto status dialog in SHUTDOWN only waits for the game to see that, which
  // it no longer can once another dialog starts: done.
  PSPDialog.prototype.FinishAutoShutdown = function () {
    if (this.status === SCE_UTILITY_STATUS_SHUTDOWN && this.UseAutoStatus()) {
      this.FinishVolatile()
      this.status = SCE_UTILITY_STATUS_NONE
    }
  }

  PSPDialog.prototype.ChangeStatus = function (newStatus, delayUs) {
    if (delayUs <= 0) {
      if (
        newStatus === SCE_UTILITY_STATUS_NONE &&
        this.status === SCE_UTILITY_STATUS_SHUTDOWN
      ) {
        this.FinishVolatile()
      } else if (
        newStatus === SCE_UTILITY_STATUS_RUNNING &&
        this.status === SCE_UTILITY_STATUS_INITIALIZE
      ) {
        if (!this.volatileLocked_ && this.LocksVolatileMemory()) {
          this.volatileLocked_ = KernelVolatileMemLock(0, 0, 0) === 0
        }
      }
      this.status = newStatus
      this.pendingStatus = newStatus
      this.pendingStatusTicks = 0
    } else {
      this.pendingStatus = newStatus
      this.pendingStatusTicks = CoreTiming_GetTicks() + usToCycles(delayUs)
    }
  }

  PSPDialog.prototype.FinishVolatile = function () {
    if (!this.volatileLocked_) {
      return
    }
    if (KernelVolatileMemUnlock(0) === 0) {
      this.volatileLocked_ = false
      // Simulate modifications to volatile memory.
      Memory_Memset(
        PSP_GetVolatileMemoryStart(),
        0,
        PSP_GetVolatileMemoryEnd() - PSP_GetVolatileMemoryStart()
      )
    }
  }

  PSPDialog.prototype.FinishInit = function () {
    // The thread has locked volatile memory. An auto status dialog may be past
    // INITIALIZE already, and must still let go of it on shutdown.
    if (this.ReadStatus() === SCE_UTILITY_STATUS_NONE) {
      KernelVolatileMemUnlock(0)
      return -1
    }
    this.volatileLocked_ = true
    if (this.ReadStatus() === SCE_UTILITY_STATUS_INITIALIZE) {
      this.ChangeStatus(SCE_UTILITY_STATUS_RUNNING, 0)
    }
    return 0
  }

  PSPDialog.prototype.FinishShutdown = function () {
    if (this.ReadStatus() !== SCE_UTILITY_STATUS_SHUTDOWN) {
      return -1
    }
    this.ChangeStatus(SCE_UTILITY_STATUS_NONE, 0)
    return 0
  }

  PSPDialog.prototype.ChangeStatusInit = function (delayUs) {
    var params
    this.ChangeStatus(SCE_UTILITY_STATUS_INITIALIZE, 0)

    params = this.GetCommonParam()
    if (params) {
      UtilityDialogInitialize(
        this.DialogType(),
        delayUs,
        params[DIALOG_accessThread],
        params[DIALOG_graphicsThread]
      )
    } else {
      this.ChangeStatus(SCE_UTILITY_STATUS_RUNNING, delayUs)
    }
  }

  PSPDialog.prototype.ChangeStatusShutdown = function (delayUs) {
    // If we're doing shutdown right away and skipped start, we don't run the
    // dialog thread.
    var skipDialogShutdown =
      this.status === SCE_UTILITY_STATUS_NONE &&
      this.pendingStatus === SCE_UTILITY_STATUS_NONE
    var params
    this.ChangeStatus(SCE_UTILITY_STATUS_SHUTDOWN, 0)

    params = this.GetCommonParam()
    if (params && !skipDialogShutdown) {
      UtilityDialogShutdown(
        this.DialogType(),
        delayUs,
        params[DIALOG_accessThread],
        params[DIALOG_graphicsThread]
      )
    } else {
      this.ChangeStatus(SCE_UTILITY_STATUS_NONE, delayUs)
    }
  }

  PSPDialog.prototype.StartDraw = function () {
    PPGeBegin()
    PPGeDrawRect(0, 0, 480, 272, this.CalcFadedColor(0x20000000))
  }

  PSPDialog.prototype.EndDraw = function () {
    PPGeEnd()
  }

  function PSPDialog_Shutdown(dialog, force) {
    if (force) {
      dialog.ChangeStatus(SCE_UTILITY_STATUS_NONE, 0)
    } else {
      dialog.ChangeStatus(SCE_UTILITY_STATUS_SHUTDOWN, 0)
    }
    return 0
  }

  PSPDialog.prototype.Shutdown = function (force) {
    return PSPDialog_Shutdown(this, force)
  }

  PSPDialog.prototype.StartFade = function (fadeIn) {
    this.isFading = true
    this.fadeTimer = 0
    this.fadeIn = fadeIn
  }

  PSPDialog.prototype.UpdateFade = function (animSpeed) {
    if (this.isFading) {
      // At least a frame per Update, or it would never finish.
      this.fadeTimer = fround(
        this.fadeTimer + fround(Math.max(animSpeed, 1) / 60)
      )
      if (this.fadeTimer < DIALOG_FADE_TIME) {
        this.fadeValue = Math.floor((this.fadeTimer / DIALOG_FADE_TIME) * 255)
        if (!this.fadeIn) {
          this.fadeValue = 255 - this.fadeValue
        }
      } else {
        this.fadeValue = this.fadeIn ? 255 : 0
        this.isFading = false
        if (!this.fadeIn) {
          this.FinishFadeOut()
        }
      }
    }
  }

  PSPDialog.prototype.FinishFadeOut = function () {
    this.ChangeStatus(SCE_UTILITY_STATUS_FINISHED, 0)
  }

  PSPDialog.prototype.CalcFadedColor = function (inColor) {
    var alpha = Math.floor(((inColor >>> 24) * this.fadeValue) / 255)
    return ((inColor & 0x00ffffff) | (alpha << 24)) >>> 0
  }

  PSPDialog.prototype.UpdateButtons = function () {
    this.lastButtons = __CtrlPeekButtons()
    this.buttons = __CtrlReadLatch()
  }

  // Input is fine while fading in, but not while fading out: the choice has
  // already been made.
  PSPDialog.prototype.IsFadingOut = function () {
    return this.isFading && !this.fadeIn
  }

  PSPDialog.prototype.IsButtonPressed = function (checkButton) {
    return !this.IsFadingOut() && (this.buttons & checkButton) !== 0
  }

  // JS: the frames are counted by button in this.held_, not in a variable of
  // the caller.
  PSPDialog.prototype.IsButtonHeld = function (
    checkButton,
    framesHeldThreshold,
    framesHeldRepeatRate
  ) {
    var btnWasHeldLastFrame =
      this.lastButtons & checkButton && __CtrlPeekButtons() & checkButton
    var framesHeld
    if (this.IsFadingOut() || !btnWasHeldLastFrame) {
      this.held_[checkButton] = 0
      return false
    }
    framesHeld = (this.held_[checkButton] || 0) + 1
    this.held_[checkButton] = framesHeld

    // It's considered held for dialog purposes after 30 frames (~0.5 seconds),
    // and set to repeat every 10 frames, by default.
    if (framesHeldThreshold === undefined) {
      framesHeldThreshold = 30
      framesHeldRepeatRate = 10
    }
    return (
      framesHeld >= framesHeldThreshold &&
      framesHeld % framesHeldRepeatRate === 0
    )
  }

  PSPDialog.prototype.FadedStyle = function (align, scale) {
    var textStyle = new PPGeStyle(align, scale)
    textStyle.color = this.CalcFadedColor(textStyle.color)
    textStyle.hasShadow = true
    textStyle.shadowColor = this.CalcFadedColor(textStyle.shadowColor)
    return textStyle
  }

  PSPDialog.prototype.FadedImageStyle = function () {
    return new PPGeImageStyle(this.CalcFadedColor(0xffffffff))
  }

  PSPDialog.prototype.DisplayButtons = function (flags, caption) {
    var textStyle = this.FadedStyle(PPGeAlign_BOX_LEFT, DIALOG_FONT_SCALE)
    var x1 = 183.5
    var x2 = 261.5
    var commonParams = this.GetCommonParam()
    if (!commonParams) {
      return
    }

    if (commonParams[DIALOG_buttonSwap] === 1) {
      x1 = 261.5
      x2 = 183.5
    }
    if (flags & DS_BUTTON_OK) {
      PPGeDrawAtlasImage(this.okButtonImg, x2, 254, 11.5, 11.5, textStyle)
      PPGeDrawText(caption || dialog_T("Enter"), x2 + 14.5, 252, textStyle)
    }
    if (flags & DS_BUTTON_CANCEL) {
      PPGeDrawAtlasImage(this.cancelButtonImg, x1, 254, 11.5, 11.5, textStyle)
      PPGeDrawText(caption || dialog_T("Back"), x1 + 14.5, 252, textStyle)
    }
  }

  // Returns 0 or an error: what every InitStart checks first in
  // sceUtility_Driver: the address, then the size against the ones that type
  // accepts (utility/dialog/sizes), then the rest of the range.
  function PSPDialog_CheckRequest(addr, sizes) {
    var size
    if (!Memory_IsValidRange(addr, DIALOG_COMMON_SIZE)) {
      return SCE_ERROR_UTILITY_INVALID_ADDRESS
    }
    size = Memory_Read_U32(addr)
    if (sizes.indexOf(size) < 0) {
      return SCE_ERROR_UTILITY_INVALID_PARAM_SIZE
    }
    if (!Memory_IsValidRange(addr, size)) {
      return SCE_ERROR_UTILITY_INVALID_ADDRESS
    }
    return 0
  }

  function PSPDialog_GetConfirmButton() {
    if (g_CompatFlags.ForceCircleButtonConfirm) {
      return CTRL_CIRCLE
    }
    return g_Config.iButtonPreference === PSP_SYSTEMPARAM_BUTTON_CROSS
      ? CTRL_CROSS
      : CTRL_CIRCLE
  }

  function PSPDialog_GetCancelButton() {
    return PSPDialog_GetConfirmButton() === CTRL_CIRCLE
      ? CTRL_CROSS
      : CTRL_CIRCLE
  }

  // The common part of DisplayMessage2 and of the DisplayMessage of
  // PSPMsgDialog: a text in the middle of the screen between two lines, with
  // its choices and a bar when it is too long.
  // texts: [text1, text2a, text2b, text3a, text3b]
  function dialog_DisplayMessage(
    dialog,
    texts,
    hasYesNo,
    hasOK,
    fontScale,
    wrapWidths,
    left,
    right
  ) {
    var buttonStyle = dialog.FadedStyle(PPGeAlign_BOX_CENTER, fontScale)
    var messageStyle = dialog.FadedStyle(PPGeAlign_BOX_HCENTER, fontScale)
    var styleRight = dialog.FadedStyle(PPGeAlign_BOX_RIGHT, fontScale)
    var styleLeft = dialog.FadedStyle(PPGeAlign_BOX_LEFT, fontScale)
    var line2 = !!(texts[1] || texts[2])
    var line3 = !!(texts[3] || texts[4])
    var kind = dialog_TextKind(texts[0])
    var wrapWidth = wrapWidths[0]
    var height1
    var height2 = 0
    var height3 = 0
    var marginTop = line2 || line3 ? 11 : 0
    var totalHeight
    var visibleHeight
    var h2
    var centerY = 135
    var sy
    var ey
    var buttonY
    var y
    var scrollMax
    var bobHeight
    var bobY1

    function drawSelectionBoxAndAdjust(x) {
      // Box has a fixed size.
      var w = 15
      var h = 8
      PPGeDrawRect(
        x - w,
        buttonY - h,
        x + w,
        buttonY + h,
        dialog.CalcFadedColor(0x6dcfcfcf)
      )
      centerY -= h + 5
      sy -= h + 5
      ey = buttonY + h * 2 + 5
    }

    function drawPair(a, b, lineY) {
      if (a && b) {
        PPGeDrawTextWrapped(a, 240 - 5, lineY, wrapWidth, 0, styleRight)
      } else if (a) {
        PPGeDrawTextWrapped(a, 240, lineY, wrapWidth, 0, messageStyle)
      }
      if (b) {
        PPGeDrawTextWrapped(b, 240 + 5, lineY, wrapWidth, 0, styleLeft)
      }
    }

    function buttonDown(btn) {
      if (dialog.IsButtonPressed(btn)) {
        dialog.held_[btn] = 0
        return true
      }
      return dialog.IsButtonHeld(btn, 1, 1)
    }

    if (kind.nonASCII) {
      wrapWidth = wrapWidths[1]
      if (kind.big) {
        messageStyle.scale = 0.6
      }
    }

    height1 = PPGeMeasureText(
      texts[0],
      fontScale,
      PPGE_LINE_WRAP_WORD,
      wrapWidth
    ).h
    if (line2) {
      height2 = PPGeMeasureText(
        texts[1] + "  " + texts[2],
        fontScale,
        PPGE_LINE_USE_ELLIPSIS,
        wrapWidth
      ).h
    }
    if (line3) {
      height3 = PPGeMeasureText(
        texts[3] + "  " + texts[4],
        fontScale,
        PPGE_LINE_USE_ELLIPSIS,
        wrapWidth
      ).h
    }
    totalHeight = height1 + height2 + height3 + marginTop
    // The PSP normally only shows about 8 lines at a time.
    // For improved UX, we intentionally show part of the next line.
    visibleHeight = Math.min(totalHeight, 175)
    h2 = visibleHeight / 2

    sy = centerY - h2 - 15
    ey = centerY + h2 + 20
    buttonY = centerY + h2 + 5

    if (hasYesNo) {
      drawSelectionBoxAndAdjust(dialog.yesnoChoice === 1 ? 204 : 273)
      PPGeDrawText(dialog_T("Yes"), 203, buttonY - 1, buttonStyle)
      PPGeDrawText(dialog_T("No"), 272, buttonY - 1, buttonStyle)
      if (dialog.IsButtonPressed(CTRL_LEFT) && dialog.yesnoChoice === 0) {
        dialog.yesnoChoice = 1
      } else if (
        dialog.IsButtonPressed(CTRL_RIGHT) &&
        dialog.yesnoChoice === 1
      ) {
        dialog.yesnoChoice = 0
      }
      buttonY += 8 + 5
    }

    if (hasOK) {
      drawSelectionBoxAndAdjust(240)
      PPGeDrawText(dialog_T("OK"), 239, buttonY - 1, buttonStyle)
      buttonY += 8 + 5
    }

    PPGeScissor(
      0,
      Math.floor(centerY - h2 - 2),
      480,
      Math.floor(centerY + h2 + 2)
    )
    y = centerY - h2 - dialog.scrollPos_
    PPGeDrawTextWrapped(texts[0], 240, y, wrapWidth, 0, messageStyle)
    drawPair(texts[1], texts[2], y + height1 + marginTop)
    drawPair(texts[3], texts[4], y + height1 + height2 + marginTop)
    PPGeScissorReset()

    // Do we need a scrollbar?
    if (visibleHeight < totalHeight) {
      scrollMax = totalHeight - visibleHeight
      bobHeight = (visibleHeight / totalHeight) * visibleHeight
      bobY1 =
        centerY -
        h2 +
        (dialog.scrollPos_ / scrollMax) * (visibleHeight - bobHeight)
      PPGeDrawRect(
        right - 5,
        bobY1,
        right,
        bobY1 + bobHeight,
        dialog.CalcFadedColor(0xffcccccc)
      )
      if (buttonDown(CTRL_DOWN) && dialog.scrollPos_ < scrollMax) {
        dialog.scrollPos_ = Math.min(scrollMax, dialog.scrollPos_ + 5)
      }
      if (buttonDown(CTRL_UP) && dialog.scrollPos_ > 0) {
        dialog.scrollPos_ = Math.max(0, dialog.scrollPos_ - 5)
      }
    }

    PPGeDrawRect(left, sy, right, sy + 1, dialog.CalcFadedColor(0xffffffff))
    PPGeDrawRect(left, ey, right, ey + 1, dialog.CalcFadedColor(0xffffffff))
  }

  // Without the scrollbar, we have 350 total pixels.
  PSPDialog.prototype.DisplayMessage2 = function (
    text1,
    text2a,
    text2b,
    text3a,
    text3b
  ) {
    dialog_DisplayMessage(
      this,
      [text1, text2a || "", text2b || "", text3a || "", text3b || ""],
      false,
      false,
      DIALOG_FONT_SCALE,
      [300, 336],
      60,
      420
    )
  }

  // --- Core/Dialog/PSPMsgDialog.cpp ---

  var SCE_UTILITY_MSGDIALOG_OPTION_ERRORSOUND = 0x00000000
  var SCE_UTILITY_MSGDIALOG_OPTION_TEXTSOUND = 0x00000001
  var SCE_UTILITY_MSGDIALOG_OPTION_NOSOUND = 0x00000002
  var SCE_UTILITY_MSGDIALOG_OPTION_YESNO = 0x00000010
  var SCE_UTILITY_MSGDIALOG_OPTION_OK = 0x00000020
  var SCE_UTILITY_MSGDIALOG_OPTION_NOCANCEL = 0x00000080
  var SCE_UTILITY_MSGDIALOG_OPTION_DEFAULT_NO = 0x00000100
  var SCE_UTILITY_MSGDIALOG_SIZE_V1 = 572
  var SCE_UTILITY_MSGDIALOG_SIZE_V2 = 580
  var SCE_UTILITY_MSGDIALOG_SIZE_V3 = 708
  // OR of all options coded to display warning
  var SCE_UTILITY_MSGDIALOG_OPTION_SUPPORTED = 0x000001b3

  // struct pspMessageDialog, in words and in bytes
  var MSGDIALOG_result = 48 >> 2
  var MSGDIALOG_type = 52 >> 2
  var MSGDIALOG_errorNum = 56 >> 2
  var MSGDIALOG_string = 60
  var MSGDIALOG_options = 572 >> 2
  var MSGDIALOG_buttonPressed = 576 >> 2
  var MSGDIALOG_okayButton = 580
  var MSGDIALOG_cancelButton = 644

  // These are rough, it seems to take a long time to init, and probably depends
  // on threads. This takes like 700ms on a PSP but that's annoyingly long.
  var MSG_INIT_DELAY_US = 300000
  var MSG_SHUTDOWN_DELAY_US = 26000

  var DS_MSG = 0x1
  var DS_ERRORMSG = 0x2
  var DS_YESNO = 0x4
  var DS_DEFNO = 0x8
  var DS_OK = 0x10
  var DS_VALIDBUTTON = 0x20
  var DS_CANCELBUTTON = 0x40
  var DS_NOSOUND = 0x80
  var DS_ERROR = 0x100
  var DS_ABORT = 0x200

  function PSPMsgDialog(type) {
    PSPDialog.call(this, type)
    this.flag = 0
    this.framesRun_ = 0
    this.messageDialog = dialog_CopyRequest(0, 0, SCE_UTILITY_MSGDIALOG_SIZE_V3)
    this.messageDialogAddr = 0
    this.msgText = ""
  }

  dialog_Extend(PSPMsgDialog, PSPDialog)

  PSPMsgDialog.prototype.UseAutoStatus = function () {
    return !!g_CompatFlags.MsgDialogAutoStatus
  }

  PSPMsgDialog.prototype.GetCommonParam = function () {
    return this.messageDialog.S32
  }

  PSPMsgDialog.prototype.Init = function (paramAddr) {
    var check
    var size
    var words
    var options
    var type
    // Ignore if already running
    if (this.GetStatus() !== SCE_UTILITY_STATUS_NONE) {
      ERROR_LOG("sceUtility", "sceUtilityMsgDialogInitStart: invalid status")
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }

    check = PSPDialog_CheckRequest(paramAddr, [
      SCE_UTILITY_MSGDIALOG_SIZE_V1,
      SCE_UTILITY_MSGDIALOG_SIZE_V2,
      SCE_UTILITY_MSGDIALOG_SIZE_V3,
    ])
    if (check !== 0) {
      return check
    }
    if (!Memory_IsValid4AlignedAddress(paramAddr)) {
      return SCE_KERNEL_ERROR_BAD_ARGUMENT // untested
    }
    this.messageDialogAddr = paramAddr

    size = Memory_Read_U32(paramAddr)
    // Only copy the right size to support different request format
    this.messageDialog = dialog_CopyRequest(
      paramAddr,
      size,
      SCE_UTILITY_MSGDIALOG_SIZE_V3
    )
    words = this.messageDialog.S32
    options = words[MSGDIALOG_options]
    type = words[MSGDIALOG_type]
    if (options & ~SCE_UTILITY_MSGDIALOG_OPTION_SUPPORTED) {
      ERROR_LOG(
        "sceUtility",
        "PSPMsgDialog options not coded : 0x%08x",
        options & ~SCE_UTILITY_MSGDIALOG_OPTION_SUPPORTED
      )
    }

    this.flag = 0
    this.framesRun_ = 0
    this.scrollPos_ = 0
    this.held_ = {}

    // Check request invalidity
    if (type === 0 && !(words[MSGDIALOG_errorNum] & 0x80000000)) {
      this.flag |= DS_ERROR
      words[MSGDIALOG_result] = SCE_ERROR_UTILITY_MSGDIALOG_ERRORCODEINVALID
    } else if (size === SCE_UTILITY_MSGDIALOG_SIZE_V2 && type === 1) {
      if (
        options &
        ~(
          SCE_UTILITY_MSGDIALOG_OPTION_TEXTSOUND |
          SCE_UTILITY_MSGDIALOG_OPTION_YESNO |
          SCE_UTILITY_MSGDIALOG_OPTION_DEFAULT_NO
        )
      ) {
        this.flag |= DS_ERROR
        words[MSGDIALOG_result] = SCE_ERROR_UTILITY_MSGDIALOG_BADOPTION
      }
    } else if (size === SCE_UTILITY_MSGDIALOG_SIZE_V3) {
      if (
        options & SCE_UTILITY_MSGDIALOG_OPTION_DEFAULT_NO &&
        !(options & SCE_UTILITY_MSGDIALOG_OPTION_YESNO)
      ) {
        this.flag |= DS_ERROR
        words[MSGDIALOG_result] = SCE_ERROR_UTILITY_MSGDIALOG_BADOPTION
      }
      if (options & ~SCE_UTILITY_MSGDIALOG_OPTION_SUPPORTED) {
        this.flag |= DS_ERROR
        words[MSGDIALOG_result] = SCE_ERROR_UTILITY_MSGDIALOG_BADOPTION
      }
    }

    if (this.flag === 0) {
      this.yesnoChoice = 1
      if (type === 1) {
        this.flag |= DS_MSG
      }
      if (type === 0) {
        this.flag |= DS_ERRORMSG
      }
      if (
        options & SCE_UTILITY_MSGDIALOG_OPTION_YESNO &&
        (size === SCE_UTILITY_MSGDIALOG_SIZE_V3 ||
          (size === SCE_UTILITY_MSGDIALOG_SIZE_V2 && type === 1))
      ) {
        this.flag |= DS_YESNO
      }
      if (options & SCE_UTILITY_MSGDIALOG_OPTION_DEFAULT_NO) {
        this.yesnoChoice = 0
        this.flag |= DS_DEFNO
      }
      if (
        options & SCE_UTILITY_MSGDIALOG_OPTION_OK &&
        size === SCE_UTILITY_MSGDIALOG_SIZE_V3
      ) {
        this.yesnoChoice = 1
        this.flag |= DS_OK
      }
      if (this.flag & (DS_YESNO | DS_OK)) {
        this.flag |= DS_VALIDBUTTON
      }
      if (
        !(
          options & SCE_UTILITY_MSGDIALOG_OPTION_NOCANCEL &&
          size === SCE_UTILITY_MSGDIALOG_SIZE_V3
        )
      ) {
        this.flag |= DS_CANCELBUTTON
      }
      if (options & SCE_UTILITY_MSGDIALOG_OPTION_NOSOUND) {
        this.flag |= DS_NOSOUND
      }
    }

    if (this.flag & DS_ERRORMSG) {
      this.FormatErrorCode(words[MSGDIALOG_errorNum])
    } else {
      this.msgText = dialog_FixedString(
        this.messageDialog.U8,
        MSGDIALOG_string,
        511
      )
    }

    this.ChangeStatusInit(MSG_INIT_DELAY_US)

    this.UpdateButtons()
    this.InitCommon()
    this.StartFade(true)
    return 0
  }

  PSPMsgDialog.prototype.FormatErrorCode = function (code) {
    var number = " (" + hex8(code) + ")"
    switch (code | 0) {
      case SCE_UTILITY_SAVEDATA_ERROR_LOAD_DATA_BROKEN | 0:
        this.msgText = dialog_T("MsgErrorSavedataDataBroken") + number
        break

      case SCE_UTILITY_SAVEDATA_ERROR_LOAD_NO_MS | 0:
      case SCE_UTILITY_SAVEDATA_ERROR_RW_NO_MEMSTICK | 0:
      case SCE_UTILITY_SAVEDATA_ERROR_SAVE_NO_MS | 0:
      case SCE_UTILITY_SAVEDATA_ERROR_DELETE_NO_MS | 0:
      case SCE_UTILITY_SAVEDATA_ERROR_SIZES_NO_MS | 0:
        this.msgText = dialog_T("MsgErrorSavedataNoMS") + number
        break

      case SCE_UTILITY_SAVEDATA_ERROR_LOAD_NO_DATA | 0:
      case SCE_UTILITY_SAVEDATA_ERROR_RW_NO_DATA | 0:
      case SCE_UTILITY_SAVEDATA_ERROR_DELETE_NO_DATA | 0:
      case SCE_UTILITY_SAVEDATA_ERROR_SIZES_NO_DATA | 0:
        this.msgText = dialog_T("MsgErrorSavedataNoData") + number
        break

      case SCE_UTILITY_SAVEDATA_ERROR_RW_MEMSTICK_FULL | 0:
      case SCE_UTILITY_SAVEDATA_ERROR_SAVE_MS_NOSPACE | 0:
        this.msgText = dialog_T("MsgErrorSavedataMSFull") + number
        break

      default:
        this.msgText = dialog_T("MsgErrorCode") + " " + hex8(code)
    }
  }

  // Without the scrollbar, we have 390 total pixels.
  PSPMsgDialog.prototype.DisplayMessage = function (text, hasYesNo, hasOK) {
    dialog_DisplayMessage(
      this,
      [text, "", "", "", ""],
      hasYesNo,
      hasOK,
      0.65,
      [340, 376],
      40,
      440
    )
  }

  PSPMsgDialog.prototype.Update = function (animSpeed) {
    var words = this.messageDialog.S32
    var bytes = this.messageDialog.U8
    var size = words[DIALOG_size]
    var v3 = size === SCE_UTILITY_MSGDIALOG_SIZE_V3
    if (this.GetStatus() !== SCE_UTILITY_STATUS_RUNNING) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }

    // On a PSP, an Abort only takes effect from the 8th Update, whatever
    // animSpeed is (utility/dialog/abort). With an Update only every other
    // vblank it took 6, so it isn't purely a count, but this is right for the
    // usual one per vblank.
    this.framesRun_++
    if (
      this.flag & DS_ERROR ||
      (this.flag & DS_ABORT && this.framesRun_ >= 8)
    ) {
      this.ChangeStatus(SCE_UTILITY_STATUS_FINISHED, 0)
    } else {
      this.UpdateButtons()
      this.UpdateCommon()
      this.UpdateFade(animSpeed)

      this.StartDraw()
      // white -> RGB(168,173,189), black -> RGB(129,134,150)
      PPGeDrawRect(0, 0, 480, 272, this.CalcFadedColor(0xc0c8b2ac))

      if (this.flag & (DS_MSG | DS_ERRORMSG)) {
        this.DisplayMessage(
          this.msgText,
          (this.flag & DS_YESNO) !== 0,
          (this.flag & DS_OK) !== 0
        )
      }

      if (this.flag & (DS_OK | DS_VALIDBUTTON)) {
        this.DisplayButtons(
          DS_BUTTON_OK,
          v3 ? dialog_FixedString(bytes, MSGDIALOG_okayButton, 64) : ""
        )
      }

      if (this.flag & DS_CANCELBUTTON) {
        this.DisplayButtons(
          DS_BUTTON_CANCEL,
          v3 ? dialog_FixedString(bytes, MSGDIALOG_cancelButton, 64) : ""
        )
      }

      if (
        this.IsButtonPressed(this.cancelButtonFlag) &&
        this.flag & DS_CANCELBUTTON
      ) {
        if (
          v3 ||
          (size === SCE_UTILITY_MSGDIALOG_SIZE_V2 && this.flag & DS_YESNO)
        ) {
          words[MSGDIALOG_buttonPressed] = 3
        } else {
          words[MSGDIALOG_buttonPressed] = 0
        }
        this.StartFade(false)
      } else if (
        this.IsButtonPressed(this.okButtonFlag) &&
        this.flag & DS_VALIDBUTTON
      ) {
        words[MSGDIALOG_buttonPressed] = this.yesnoChoice === 0 ? 2 : 1
        this.StartFade(false)
      }

      this.EndDraw()

      words[MSGDIALOG_result] = 0
    }

    Memory_MemcpyFrom(this.messageDialogAddr, bytes.subarray(0, size))
    return 0
  }

  PSPMsgDialog.prototype.Abort = function () {
    // Katekyoushi Hitman Reborn! Battle Arena expects this to fail when not
    // running.
    if (this.GetStatus() !== SCE_UTILITY_STATUS_RUNNING) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }
    // Status is not actually changed until Update().
    this.flag |= DS_ABORT
    return 0
  }

  PSPMsgDialog.prototype.Shutdown = function (force) {
    if (this.GetStatus() !== SCE_UTILITY_STATUS_FINISHED && !force) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }
    PSPDialog_Shutdown(this, force)
    if (!force) {
      this.ChangeStatusShutdown(MSG_SHUTDOWN_DELAY_US)
    }
    return 0
  }

  // --- Core/Dialog/PSPOskConstants.cpp ---

  // enum OskKeyboardDisplay
  var OSK_KEYBOARD_LATIN_LOWERCASE = 0
  var OSK_KEYBOARD_LATIN_UPPERCASE = 1
  var OSK_KEYBOARD_HIRAGANA = 2
  var OSK_KEYBOARD_KATAKANA = 3
  var OSK_KEYBOARD_KOREAN = 4
  var OSK_KEYBOARD_RUSSIAN_LOWERCASE = 5
  var OSK_KEYBOARD_RUSSIAN_UPPERCASE = 6
  var OSK_KEYBOARD_LATIN_FW_LOWERCASE = 7
  var OSK_KEYBOARD_LATIN_FW_UPPERCASE = 8
  var OSK_KEYBOARD_COUNT = 9

  // Japanese (Kana) diacritics
  var osk_diacritics = [
    "\u304b\u304c\u304d\u304e\u304f\u3050\u3051\u3052\u3053\u3054\u3055\u3056\u3057\u3058\u3059\u305a\u305b\u305c\u305d\u305e\u305f\u3060\u3061\u3062\u3064\u3065\u3066\u3067\u3068\u3069" +
      "\u306f\u3070\u3071\u3070\u3072\u3073\u3074\u3073\u3075\u3076\u3077\u3076\u3078\u3079\u307a\u3079\u307b\u307c\u307d\u307c" +
      "\u30a6\u30f4\u30ab\u30ac\u30ad\u30ae\u30af\u30b0\u30b1\u30b2\u30b3\u30b4\u30b5\u30b6\u30b7\u30b8\u30b9\u30ba\u30bb\u30bc\u30bd\u30be\u30bf\u30c0\u30c1\u30c2\u30c4\u30c5\u30c6\u30c7\u30c8\u30c9" +
      "\u30cf\u30d0\u30d1\u30d0\u30d2\u30d3\u30d4\u30d3\u30d5\u30d6\u30d7\u30d6\u30d8\u30d9\u30da\u30d9\u30db\u30dc\u30dd\u30dc",
    "\u306f\u3071\u3070\u3071\u3072\u3074\u3073\u3074\u3075\u3077\u3076\u3077\u3078\u307a\u3079\u307a\u307b\u307d\u307c\u307d" +
      "\u30cf\u30d1\u30d0\u30d1\u30d2\u30d4\u30d3\u30d4\u30d5\u30d7\u30d6\u30d7\u30d8\u30da\u30d9\u30da\u30db\u30dd\u30dc\u30dd",
  ]

  // Korean (Hangul) consonant
  var osk_korCons = "\u3131\u3132\u3134\u3137\u3138\u3139\u3141\u3142\u3143\u3145\u3146\u3147\u3148\u3149\u314a\u314b\u314c\u314d\u314e"

  // Korean (Hangul) vowels, some vowels are not used, they will be spaces
  var osk_korVowel = "\u314f\u3150\u3151\u3152\u3153\u3154\u3155\u3156\u3157   \u315b\u315c   \u3160\u3161 \u3163"

  // Korean (Hangul) last consonant (diacritics)
  var osk_korLCons = "\u3131\u3132\u3133\u3134\u3135\u3136\u3137\u3139\u313a\u313b\u313c\u313d\u313e\u313f\u3140\u3141\u3142\u3144\u3145\u3146\u3147\u3148\u314a\u314b\u314c\u314d\u314e"

  // Korean (Hangul) vowel combination key: added, before, after
  var osk_korVowelCom = [
    0, 8, 9, 1, 8, 10, 20, 8, 11, 4, 13, 14, 5, 13, 15, 20, 13, 16, 20, 18, 19,
  ]

  // Korean (Hangul) last consonant combination key: added, before, after
  var osk_korLConsCom = [
    18, 0, 2, 21, 3, 4, 26, 3, 5, 0, 7, 8, 15, 7, 9, 16, 7, 10, 18, 7, 11, 24,
    7, 12, 25, 7, 13, 26, 7, 14, 18, 16, 17,
  ]

  // Korean (Hangul) last consonant separation key
  var osk_korLConsSpr = [
    2, 1, 9, 4, 4, 12, 5, 4, 18, 8, 8, 0, 9, 8, 6, 10, 8, 7, 11, 8, 9, 12, 8,
    16, 13, 8, 17, 14, 8, 18, 17, 17, 9,
  ]

  var osk_keys = [
    // Latin Lowercase
    [
      "1234567890-+",
      "qwertyuiop[]",
      "asdfghjkl;@~",
      "zxcvbnm,./?\\",
      "=<>'\u20ac\u00a5&\u00a7\u00a3*()",
    ],
    // Latin Uppercase
    [
      "!@#$%^&*()_+",
      "QWERTYUIOP{}",
      'ASDFGHJKL:"`',
      "ZXCVBNM<>/?|",
      "=<>'\u20ac\u00a5&\u00a7-[]",
    ],
    // Hiragana
    [
      "\u3042\u304b\u3055\u305f\u306a\u306f\u307e\u3084\u3089\u308f\u3041\u3083\u3063",
      "\u3044\u304d\u3057\u3061\u306b\u3072\u307f\u3000\u308a\u3000\u3043\u3000\u3000",
      "\u3046\u304f\u3059\u3064\u306c\u3075\u3080\u3086\u308b\u3092\u3045\u3085\u309b",
      "\u3048\u3051\u305b\u3066\u306d\u3078\u3081\u3000\u308c\u3000\u3047\u3000\u309c",
      "\u304a\u3053\u305d\u3068\u306e\u307b\u3082\u3088\u308d\u3093\u3049\u3087\u30fc",
      "\u30fb\u3002\u3001\u300c\u300d\u300e\u300f\u301c     ",
    ],
    // Katakana
    [
      "\u30a2\u30ab\u30b5\u30bf\u30ca\u30cf\u30de\u30e4\u30e9\u30ef\u30a1\u30e3\u30c3",
      "\u30a4\u30ad\u30b7\u30c1\u30cb\u30d2\u30df\u3000\u30ea\u3000\u30a3\u3000\u3000",
      "\u30a6\u30af\u30b9\u30c4\u30cc\u30d5\u30e0\u30e6\u30eb\u30f2\u30a5\u30e5\u309b",
      "\u30a8\u30b1\u30bb\u30c6\u30cd\u30d8\u30e1\u3000\u30ec\u3000\u30a7\u3000\u309c",
      "\u30aa\u30b3\u30bd\u30c8\u30ce\u30db\u30e2\u30e8\u30ed\u30f3\u30a9\u30e7\u30fc",
      "\u30fb\u3002\u3001\u300c\u300d\u300e\u300f\u301c     ",
    ],
    // Korean(Hangul)
    [
      "1234567890-+",
      "\u3143\u3149\u3138\u3132\u3146!@#$%^&",
      "\u3142\u3148\u3137\u3131\u3145\u315b\u3155\u3151\u3150\u3154[]",
      "\u3141\u3134\u3147\u3139\u314e\u3157\u3153\u314f\u3163;@~",
      "\u314b\u314c\u314a\u314d\u3160\u315c\u3161<>/?|",
    ],
    // Russian Lowercase
    ["1234567890-+", "\u0439\u0446\u0443\u043a\u0435\u043d\u0433\u0448\u0449\u0437\u0445\u044a", "\u0444\u044b\u0432\u0430\u043f\u0440\u043e\u043b\u0434\u0436\u044d\u0451", "\u044f\u0447\u0441\u043c\u0438\u0442\u044c\u0431\u044e/?|"],
    // Russian Uppercase
    ["!@#$%^&*()_+", "\u0419\u0426\u0423\u041a\u0415\u041d\u0413\u0428\u0429\u0417\u0425\u042a", "\u0424\u042b\u0412\u0410\u041f\u0420\u041e\u041b\u0414\u0416\u042d\u0401", "\u042f\u0427\u0421\u041c\u0418\u0422\u042c\u0411\u042e/?|"],
    // Latin Full-width Lowercase
    [
      "\uff11\uff12\uff13\uff14\uff15\uff16\uff17\uff18\uff19\uff10\uff0d\uff0b",
      "\uff51\uff57\uff45\uff52\uff54\uff59\uff55\uff49\uff4f\uff50\uff3b\uff3d",
      "\uff41\uff53\uff44\uff46\uff47\uff48\uff4a\uff4b\uff4c\uff1b\uff20\uff5e",
      "\uff5a\uff58\uff43\uff56\uff42\uff4e\uff4d\uff0c\uff0e\uff0f\uff1f\uffe5\uffe5",
    ],
    // Latin Full-width Uppercase
    [
      "\uff01\uff20\uff03\uff04\uff05\uff3e\uff06\uff0a\uff08\uff09\uff3f\uff0b",
      "\uff31\uff37\uff25\uff32\uff34\uff39\uff35\uff29\uff2f\uff30\uff5b\uff5d",
      "\uff21\uff33\uff24\uff26\uff27\uff28\uff2a\uff2b\uff2c\uff1a\uffe5\u201d\u2018",
      "\uff3a\uff38\uff23\uff36\uff22\uff2e\uff2d\uff1c\uff1e\uff0f\uff1f\uff5c",
    ],
  ]

  // --- Core/Dialog/PSPOskDialog.cpp ---

  // struct SceUtilityOskParams, in bytes
  var OSK_fieldCount = 48
  var OSK_fields = 52
  var OSK_state = 56
  var OSK_unk_60 = 60

  // struct SceUtilityOskData, 52 bytes
  var OSKDATA_SIZE = 52
  var OSKDATA_inputtype = 16
  var OSKDATA_desc = 28
  var OSKDATA_intext = 32
  var OSKDATA_outtextlength = 36
  var OSKDATA_outtext = 40
  var OSKDATA_result = 44
  var OSKDATA_outtextlimit = 48

  // enum SceUtilityOskResult
  var PSP_UTILITY_OSK_RESULT_UNCHANGED = 0
  var PSP_UTILITY_OSK_RESULT_CANCELLED = 1
  var PSP_UTILITY_OSK_RESULT_CHANGED = 2

  // enum OskKeyboardLanguage. Internal, not from PSP.
  var OSK_LANGUAGE_ENGLISH = 0 // English half-width
  var OSK_LANGUAGE_JAPANESE = 1
  var OSK_LANGUAGE_KOREAN = 2
  var OSK_LANGUAGE_RUSSIAN = 3
  var OSK_LANGUAGE_ENGLISH_FW = 4 // English full-width (mostly used in Japanese games)
  var OSK_LANGUAGE_COUNT = 5

  // OskKeyboardCases[lang][lowercase, uppercase]
  var osk_KeyboardCases = [
    [OSK_KEYBOARD_LATIN_LOWERCASE, OSK_KEYBOARD_LATIN_UPPERCASE],
    [OSK_KEYBOARD_HIRAGANA, OSK_KEYBOARD_KATAKANA],
    [OSK_KEYBOARD_KOREAN, OSK_KEYBOARD_KOREAN], // Korean only has one case, so just repeat it.
    [OSK_KEYBOARD_RUSSIAN_LOWERCASE, OSK_KEYBOARD_RUSSIAN_UPPERCASE],
    [OSK_KEYBOARD_LATIN_FW_LOWERCASE, OSK_KEYBOARD_LATIN_FW_UPPERCASE],
  ]

  // These are rough, it seems to take a long time to init, and probably depends
  // on threads.
  var OSK_INIT_DELAY_US = 300000
  var OSK_SHUTDOWN_DELAY_US = 40000

  var osk_numKeyCols = [12, 12, 13, 13, 12, 12, 12, 12, 12]
  var osk_numKeyRows = [5, 5, 6, 6, 5, 4, 4, 4, 4]

  var osk_KeyboardNames = [
    "English", "\u65e5\u672c\u8a9e", "\ud55c\uad6d\uc5b4", "\u0420\u0443\u0441\u0441\u043a\u0438\u0439", "English Full-width",
  ]

  // The flags of enum SceUtilityOskInputType that each keyboard serves: Latin
  // digits 1, symbols 2, lowercase 4, uppercase 8; the full-width ones 0x100 to
  // 0x800; hiragana 0x1000; half-width katakana 0x2000, katakana 0x4000; Russian
  // lowercase 0x10000, uppercase 0x20000; Korean 0x40000.
  // This isn't a complete representation of these flags, it just helps ensure
  // we show the right keyboards.
  var osk_allowedInputFlagsMap = [
    0xf, 0xe, 0x1000, 0x6000, 0x40000, 0x30000, 0x30000, 0xf00, 0xe00,
  ]
  var osk_defaultInputFlagsMap = [
    0x7, 0xa, 0x1000, 0x6000, 0x40000, 0x10000, 0x20000, 0x700, 0xa00,
  ]

  function PSPOskDialog(type) {
    PSPDialog.call(this, type)
    this.oskParams = 0
    this.oskDesc = ""
    this.selectedChar = 0
    this.inputChars = ""
    this.currentKeyboard = OSK_KEYBOARD_LATIN_LOWERCASE
    this.currentKeyboardLanguage = OSK_LANGUAGE_ENGLISH
    this.isCombinated = false
    this.i_level = 0 // for Korean Keyboard support
    this.i_value = [0, 0, 0] // for Korean Keyboard support
    this.keyQueue = [] // JS: keys of the computer
  }

  dialog_Extend(PSPOskDialog, PSPDialog)

  PSPOskDialog.prototype.GetCommonParam = function () {
    var o = Memory_Offset(this.oskParams) >> 2
    return this.oskParams ? HEAP32.subarray(o, o + 12) : null
  }

  // A 32-bit member of the field: oskParams->fields[0].
  PSPOskDialog.prototype.Field = function (offset) {
    return Memory_Read_U32(Memory_Read_U32(this.oskParams + OSK_fields) + offset)
  }

  function osk_GetWideString(addr) {
    var s = ""
    var c
    if (!addr) {
      return s
    }
    while (s.length < 2047 && Memory_IsValidRange(addr, 2)) {
      c = Memory_Read_U16(addr)
      if (c === 0) {
        break
      }
      s += String.fromCharCode(c)
      addr += 2
    }
    return s
  }

  // Returns [lang, disp]
  function osk_FindValidKeyboard(inputType, direction, lang, disp) {
    var origLang = lang
    var origDisp = disp
    // We use direction = 0 for default, but we actually move "forward".
    var matchMap = osk_allowedInputFlagsMap
    var tries = OSK_LANGUAGE_COUNT * 2
    if (inputType === 0) {
      return [lang, disp]
    }
    if (direction === 0) {
      direction = 1
      matchMap = osk_defaultInputFlagsMap
    }

    // TODO: Limit by allowed keyboards properly... this is just an
    // approximation.
    while (!(inputType & matchMap[disp]) && tries > 0) {
      if (--tries % 2 === 0) {
        lang = (OSK_LANGUAGE_COUNT + lang + direction) % OSK_LANGUAGE_COUNT
        disp = osk_KeyboardCases[lang][0]
      } else {
        disp = osk_KeyboardCases[lang][1]
      }
    }

    if (tries === 0) {
      // In case of error, let's just fall back to allowing all.
      return [origLang, origDisp]
    }
    return [lang, disp]
  }

  function osk_IsKeyboardShiftValid(inputType, lang, disp) {
    // Swap disp and check if it's valid.
    var cases = osk_KeyboardCases[lang]
    disp = disp === cases[1] ? cases[0] : cases[1]
    return (
      inputType === 0 || (inputType & osk_allowedInputFlagsMap[disp]) !== 0
    )
  }

  PSPOskDialog.prototype.Init = function (oskPtr) {
    var check
    var keyboard
    // Ignore if already running
    if (this.GetStatus() !== SCE_UTILITY_STATUS_NONE) {
      ERROR_LOG("sceUtility", "sceUtilityOskInitStart: invalid status")
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }
    check = PSPDialog_CheckRequest(oskPtr, [0x40, 0x44])
    if (check !== 0) {
      ERROR_LOG(
        "sceUtility",
        "sceUtilityOskInitStart: bad request at %08x: %08x",
        oskPtr,
        check
      )
      return check
    }

    this.oskParams = oskPtr
    // Seems to crash.
    if (
      !Memory_IsValidRange(Memory_Read_U32(oskPtr + OSK_fields), OSKDATA_SIZE)
    ) {
      ERROR_LOG("sceUtility", "sceUtilityOskInitStart: invalid field data")
      return -1
    }

    if (Memory_Read_U32(oskPtr + OSK_fieldCount) !== 1) {
      WARN_LOG(
        "sceUtility",
        "sceUtilityOskInitStart: unsupported field count %d",
        Memory_Read_U32(oskPtr + OSK_fieldCount)
      )
    }

    this.ChangeStatusInit(OSK_INIT_DELAY_US)
    this.selectedChar = 0
    keyboard = osk_FindValidKeyboard(
      this.Field(OSKDATA_inputtype),
      0,
      OSK_LANGUAGE_ENGLISH,
      OSK_KEYBOARD_LATIN_LOWERCASE
    )
    this.currentKeyboardLanguage = keyboard[0]
    this.currentKeyboard = keyboard[1]

    this.oskDesc = osk_GetWideString(this.Field(OSKDATA_desc))
    this.i_level = 0
    this.inputChars = osk_GetWideString(this.Field(OSKDATA_intext))

    // Eat any keys pressed before the dialog inited.
    this.keyQueue = []
    this.UpdateButtons()
    this.InitCommon()

    this.StartFade(true)
    return 0
  }

  // The character of the selected key.
  PSPOskDialog.prototype.SelectedKey = function () {
    var cols = osk_numKeyCols[this.currentKeyboard]
    return (
      osk_keys[this.currentKeyboard][
        Math.floor(this.selectedChar / cols)
      ].charAt(this.selectedChar % cols) || " "
    )
  }

  // The third number of the triple whose first two are a and b, or -1.
  //
  // JS: PPSSPP goes over these tables of bytes with sizeof(table) / 4, left
  // from when they had integers, and so only sees the first triples. Here they
  // are read whole.
  function osk_FindTriple(table, a, b) {
    var j
    for (j = 0; j < table.length; j += 3) {
      if (table[j] === a && table[j + 1] === b) {
        return table[j + 2]
      }
    }
    return -1
  }

  function osk_Hangul(consonant, vowel, last) {
    return String.fromCharCode(
      0xac00 + consonant * 0x24c + vowel * 0x1c + last
    )
  }

  PSPOskDialog.prototype.CombinationKorean = function (isInput) {
    var v = this.i_value
    var sw = this.SelectedKey()
    var limit = this.FieldMaxLength()
    var length = this.inputChars.length
    var before = this.inputChars.slice(0, -1)
    var last = this.inputChars.slice(-1)
    var self = this
    var tmp
    var tmp2
    var j

    // Leaves the last character as it is and adds the new one. start: whether
    // it may start another syllable.
    function append(start) {
      if (length >= limit) {
        self.isCombinated = false
        return self.inputChars
      }
      if (isInput) {
        self.i_level = 0
        if (start) {
          v[0] = osk_korCons.indexOf(sw)
          self.i_level = v[0] !== -1 ? 1 : 0
        }
      }
      return self.inputChars + sw
    }

    this.isCombinated = true

    if (length === 0 || this.i_level === 0) {
      return append(true)
    }

    if (this.i_level === 1) {
      tmp = osk_korVowel.indexOf(sw)
      if (tmp === -1) {
        return append(true)
      }
      if (isInput) {
        v[1] = tmp
        this.i_level = 2
      }
      return before + osk_Hangul(v[0], tmp, 0)
    }

    if (this.i_level === 2) {
      tmp = osk_korVowel.indexOf(sw)
      if (tmp !== -1) {
        tmp2 = osk_FindTriple(osk_korVowelCom, tmp, v[1])
        if (tmp2 === -1) {
          return append(false)
        }
        if (isInput) {
          v[1] = tmp2
        }
        return before + osk_Hangul(v[0], tmp2, 0)
      }
      tmp2 = osk_korLCons.indexOf(sw)
      if (tmp2 === -1) {
        return append(true)
      }
      if (isInput) {
        this.i_level = 3
        v[2] = tmp2
      }
      return before + osk_Hangul(v[0], v[1], tmp2 + 1)
    }

    // this.i_level === 3
    tmp = osk_korLCons.indexOf(sw)
    if (tmp !== -1) {
      tmp2 = osk_FindTriple(osk_korLConsCom, tmp, v[2])
      if (tmp2 === -1) {
        return append(true)
      }
      if (isInput) {
        v[2] = tmp2
      }
      // JS: PPSSPP uses the consonant as the vowel here.
      return before + osk_Hangul(v[0], v[1], tmp2 + 1)
    }
    tmp = osk_korVowel.indexOf(sw)
    if (tmp === -1) {
      return append(true)
    }
    if (length >= limit) {
      this.isCombinated = false
      return this.inputChars
    }
    // The last consonant, or half of it, goes to the new syllable.
    for (j = 0; j < osk_korLConsSpr.length; j += 3) {
      if (osk_korLConsSpr[j] === v[2]) {
        last =
          osk_Hangul(v[0], v[1], osk_korLConsSpr[j + 1]) +
          osk_Hangul(osk_korLConsSpr[j + 2], tmp, 0)
        if (isInput) {
          v[0] = osk_korLConsSpr[j + 2]
          v[1] = tmp
          this.i_level = 2
        }
        return before + last
      }
    }
    tmp2 = osk_korCons.indexOf(osk_korLCons.charAt(v[2]))
    if (tmp2 === -1) {
      return append(false)
    }
    last = osk_Hangul(v[0], v[1], 0) + osk_Hangul(tmp2, tmp, 0)
    if (isInput) {
      v[0] = tmp2
      v[1] = tmp
      this.i_level = 2
    }
    return before + last
  }

  PSPOskDialog.prototype.CombinationString = function (isInput) {
    var sw = this.SelectedKey()
    var table = null
    var i

    this.isCombinated = false
    if (this.currentKeyboard === OSK_KEYBOARD_KOREAN) {
      return this.CombinationKorean(isInput)
    }
    if (isInput) {
      this.i_level = 0
    }

    if (sw === "\u309b") {
      table = osk_diacritics[0]
    } else if (sw === "\u309c") {
      table = osk_diacritics[1]
    }
    if (table) {
      for (i = 0; this.inputChars && i < table.length; i += 2) {
        if (this.inputChars.slice(-1) === table.charAt(i)) {
          this.isCombinated = true
          return this.inputChars.slice(0, -1) + table.charAt(i + 1)
        }
      }
      return this.inputChars
    }
    this.isCombinated = true
    if (this.inputChars.length < this.FieldMaxLength()) {
      return this.inputChars + sw
    }
    return this.inputChars
  }

  PSPOskDialog.prototype.RemoveKorean = function () {
    var v = this.i_value
    var tmp = -1
    var i
    if (this.i_level === 1) {
      this.i_level = 0
    } else if (this.i_level === 2) {
      for (i = 2; i < osk_korVowelCom.length && tmp === -1; i += 3) {
        if (osk_korVowelCom[i] === v[1]) {
          tmp = osk_korVowelCom[i - 1]
        }
      }
      if (tmp !== -1) {
        v[1] = tmp
        this.inputChars += osk_Hangul(v[0], v[1], 0)
      } else {
        this.i_level = 1
        this.inputChars += osk_korCons.charAt(v[0])
      }
    } else if (this.i_level === 3) {
      for (i = 2; i < osk_korLConsCom.length && tmp === -1; i += 3) {
        if (osk_korLConsCom[i] === v[2]) {
          tmp = osk_korLConsCom[i - 1]
        }
      }
      if (tmp !== -1) {
        v[2] = tmp
        this.inputChars += osk_Hangul(v[0], v[1], v[2] + 1)
      } else {
        this.i_level = 2
        this.inputChars += osk_Hangul(v[0], v[1], 0)
      }
    }
  }

  PSPOskDialog.prototype.FieldMaxLength = function () {
    var length = this.Field(OSKDATA_outtextlength) >>> 0
    var limit = this.Field(OSKDATA_outtextlimit) >>> 0
    if (length === 0) {
      return 0
    }
    if (limit > length - 1 || limit === 0) {
      return length - 1
    }
    return limit
  }

  // Only writes the text and its terminator, not the rest of the buffer.
  PSPOskDialog.prototype.WriteOutput = function (fieldResult) {
    var addr = this.Field(OSKDATA_outtext)
    var end = this.Field(OSKDATA_outtextlength) >>> 0
    var max = Math.min(this.FieldMaxLength(), this.inputChars.length)
    var i
    if (end > this.inputChars.length) {
      end = this.inputChars.length + 1
    }
    if (end !== 0 && !Memory_IsValidRange(addr, end * 2)) {
      ERROR_LOG(
        "sceUtility",
        "OSK output %08x (%d chars) isn't in memory",
        addr,
        end
      )
    } else {
      for (i = 0; i < end; i++) {
        Memory_Write_U16(i < max ? this.inputChars.charCodeAt(i) : 0, addr + i * 2)
      }
    }

    Memory_Write_U32(0, this.oskParams + DIALOG_result * 4)
    Memory_Write_U32(
      fieldResult,
      Memory_Read_U32(this.oskParams + OSK_fields) + OSKDATA_result
    )
  }

  PSPOskDialog.prototype.RenderKeyboard = function () {
    var cols = osk_numKeyCols[this.currentKeyboard]
    var rows = osk_numKeyRows[this.currentKeyboard]
    var selectedRow = Math.floor(this.selectedChar / cols)
    var selectedCol = this.selectedChar % cols
    var limit = this.FieldMaxLength()
    var drawLimit = Math.min(16, limit) // Field drew length limit.
    var keyboardLeftSide = (480 - 24 * cols) / 2
    var characterWidth = 12
    var previewLeftSide = (480 - 12 * drawLimit) / 2
    var title = (480 - 0.5 * drawLimit) / 2
    var descStyle = this.FadedStyle(PPGeAlign_BOX_CENTER, 0.5)
    var textStyle = this.FadedStyle(PPGeAlign_BOX_HCENTER, 0.5)
    var animStyle = this.FadedStyle(PPGeAlign_BOX_HCENTER, 0.5)
    var keyStyle = this.FadedStyle(PPGeAlign_BOX_HCENTER, 0.6)
    var selectedKeyStyle = this.FadedStyle(PPGeAlign_BOX_HCENTER, 0.6)
    var result
    var drawIndex
    var alpha
    var x
    var y
    var i
    var row
    var col
    var key

    PPGeDrawText(this.oskDesc, title, 20, descStyle)
    selectedKeyStyle.color = this.CalcFadedColor(0xff3060ff)

    result = this.CombinationString(false)

    drawIndex = result.length > drawLimit ? result.length - drawLimit : 0
    if (result.length === limit + 1 && drawIndex > 0) {
      // When the length reached limit, the last character don't fade in and out.
      drawIndex--
    }
    for (i = 0; i < drawLimit; i++, drawIndex++) {
      x = previewLeftSide + i * characterWidth
      if (drawIndex + 1 < result.length) {
        PPGeDrawText(result.charAt(drawIndex), x, 40, textStyle)
      } else if (drawIndex + 1 === result.length) {
        if (this.isCombinated) {
          // Fade in and out the next character so they know it's not part of the
          // string yet.
          alpha = Math.floor(
            (0.5 -
              Math.cos(((__DisplayGetNumVblanks() % 40) / 20) * Math.PI) / 2) *
              128 +
              127
          )
          animStyle.color = this.CalcFadedColor((alpha << 24) | 0x00ffffff)
          PPGeDrawText(result.charAt(drawIndex), x, 40, animStyle)
          // Also draw the underline for the same reason.
          PPGeDrawText("_", x, 40, textStyle)
        } else {
          PPGeDrawText(result.charAt(drawIndex), x, 40, textStyle)
        }
      } else {
        PPGeDrawText("_", x, 40, textStyle)
      }
    }

    for (row = 0; row < rows; row++) {
      for (col = 0; col < cols; col++) {
        key = osk_keys[this.currentKeyboard][row].charAt(col)
        x = keyboardLeftSide + 25 * col + characterWidth / 2
        y = 70 + 25 * row
        if (row === selectedRow && col === selectedCol) {
          PPGeDrawText(key, x, y, selectedKeyStyle)
          PPGeDrawText("_", x, y, keyStyle)
        } else {
          PPGeDrawText(key, x, y, keyStyle)
        }
      }
    }
  }

  PSPOskDialog.prototype.RemoveLast = function () {
    if (this.inputChars.length > 0) {
      this.inputChars = this.inputChars.slice(0, -1)
      if (this.i_level !== 0) {
        this.RemoveKorean()
      }
    }
  }

  // JS: the keys of the computer. Letters are added, whatever the keyboard on
  // the screen is, Backspace deletes and Enter ends.
  PSPOskDialog.prototype.UpdateKeys = function () {
    var key
    while (this.keyQueue.length > 0 && !this.IsFadingOut()) {
      key = this.keyQueue.shift()
      if (key === "Backspace") {
        this.RemoveLast()
      } else if (key === "Enter") {
        this.StartFade(false)
      } else if (this.inputChars.length < this.FieldMaxLength()) {
        this.i_level = 0
        this.inputChars += key
      }
    }
  }

  // Another keyboard: keeps the selection inside.
  PSPOskDialog.prototype.SetKeyboard = function (
    keyboard,
    selectedRow,
    selectedExtra
  ) {
    var cols = osk_numKeyCols[keyboard]
    this.currentKeyboard = keyboard
    this.selectedChar =
      Math.min(selectedRow, osk_numKeyRows[keyboard] - 1) * cols +
      Math.min(selectedExtra, cols - 1)
  }

  PSPOskDialog.prototype.ChangeLanguage = function (direction) {
    var lang =
      (OSK_LANGUAGE_COUNT + this.currentKeyboardLanguage + direction) %
      OSK_LANGUAGE_COUNT
    return osk_FindValidKeyboard(
      this.Field(OSKDATA_inputtype),
      direction,
      lang,
      osk_KeyboardCases[lang][0]
    )
  }

  PSPOskDialog.prototype.Update = function (animSpeed) {
    var cancelButton = PSPDialog_GetCancelButton()
    var confirmButton = PSPDialog_GetConfirmButton()
    var self = this
    var cols
    var rows
    var selectedRow
    var selectedExtra
    var actionStyle
    var guideStyle
    var cases
    var next
    if (this.GetStatus() !== SCE_UTILITY_STATUS_RUNNING) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }

    function pressed(button) {
      return self.IsButtonPressed(button) || self.IsButtonHeld(button, 10, 5)
    }

    this.UpdateButtons()
    this.UpdateCommon()
    cols = osk_numKeyCols[this.currentKeyboard]
    rows = osk_numKeyRows[this.currentKeyboard]
    selectedRow = Math.floor(this.selectedChar / cols)
    selectedExtra = this.selectedChar % cols

    this.UpdateFade(animSpeed)
    this.UpdateKeys()

    this.StartDraw()
    PPGeDrawRect(0, 0, 480, 272, this.CalcFadedColor(0x63636363))
    this.RenderKeyboard()

    actionStyle = this.FadedStyle(PPGeAlign_BOX_LEFT, 0.5)
    guideStyle = this.FadedStyle(PPGeAlign_BOX_LEFT, 0.6)

    PPGeDrawAtlasImage("I_SQUARE", 365, 222, 16, 16, guideStyle)
    PPGeDrawText(dialog_T("Space"), 390, 222, actionStyle)

    if (confirmButton !== CTRL_CIRCLE) {
      PPGeDrawAtlasImage("I_CROSS", 45, 222, 16, 16, guideStyle)
      PPGeDrawAtlasImage("I_CIRCLE", 45, 247, 16, 16, guideStyle)
    } else {
      PPGeDrawAtlasImage("I_CIRCLE", 45, 222, 16, 16, guideStyle)
      PPGeDrawAtlasImage("I_CROSS", 45, 247, 16, 16, guideStyle)
    }

    PPGeDrawText(dialog_T("Select"), 75, 222, actionStyle)
    PPGeDrawText(dialog_T("Delete"), 75, 247, actionStyle)

    PPGeDrawText("Start", 135, 220, guideStyle)
    PPGeDrawText(dialog_T("Finish"), 185, 222, actionStyle)

    if (
      this.currentKeyboardLanguage !== OSK_LANGUAGE_KOREAN &&
      osk_IsKeyboardShiftValid(
        this.Field(OSKDATA_inputtype),
        this.currentKeyboardLanguage,
        this.currentKeyboard
      )
    ) {
      PPGeDrawText("Select", 135, 245, guideStyle)
      PPGeDrawText(dialog_T("Shift"), 185, 247, actionStyle)
    }

    next = this.ChangeLanguage(-1)[0]
    if (next !== this.currentKeyboardLanguage) {
      PPGeDrawText("L", 235, 220, guideStyle)
      PPGeDrawText(osk_KeyboardNames[next], 255, 222, actionStyle)
    }

    next = this.ChangeLanguage(1)[0]
    if (next !== this.currentKeyboardLanguage) {
      PPGeDrawText("R", 235, 245, guideStyle)
      PPGeDrawText(osk_KeyboardNames[next], 255, 247, actionStyle)
    }

    if (pressed(CTRL_UP)) {
      this.selectedChar -= cols
    } else if (pressed(CTRL_DOWN)) {
      this.selectedChar += cols
    } else if (pressed(CTRL_LEFT)) {
      this.selectedChar--
      if ((this.selectedChar + cols) % cols === cols - 1) {
        this.selectedChar += cols
      }
    } else if (pressed(CTRL_RIGHT)) {
      this.selectedChar++
      if (this.selectedChar % cols === 0) {
        this.selectedChar -= cols
      }
    }

    this.selectedChar = (this.selectedChar + cols * rows) % (cols * rows)

    if (pressed(confirmButton)) {
      this.inputChars = this.CombinationString(true)
    } else if (this.IsButtonPressed(CTRL_SELECT)) {
      // Select now swaps case.
      cases = osk_KeyboardCases[this.currentKeyboardLanguage]
      next = this.currentKeyboard
      if (
        osk_IsKeyboardShiftValid(
          this.Field(OSKDATA_inputtype),
          this.currentKeyboardLanguage,
          this.currentKeyboard
        )
      ) {
        next = next === cases[1] ? cases[0] : cases[1]
      }
      this.SetKeyboard(next, selectedRow, selectedExtra)
    } else if (this.IsButtonPressed(CTRL_RTRIGGER)) {
      // RTRIGGER now cycles languages forward.
      next = this.ChangeLanguage(1)
      this.currentKeyboardLanguage = next[0]
      this.SetKeyboard(next[1], selectedRow, selectedExtra)
    } else if (this.IsButtonPressed(CTRL_LTRIGGER)) {
      // LTRIGGER now cycles languages backward.
      next = this.ChangeLanguage(-1)
      this.currentKeyboardLanguage = next[0]
      this.SetKeyboard(next[1], selectedRow, selectedExtra)
    } else if (pressed(cancelButton)) {
      this.RemoveLast()
    } else if (this.IsButtonPressed(CTRL_START)) {
      this.StartFade(false)
    } else if (
      this.IsButtonPressed(CTRL_SQUARE) &&
      this.inputChars.length < this.FieldMaxLength()
    ) {
      // Use a regular space if the current keyboard isn't Japanese nor
      // full-width English
      if (
        this.currentKeyboardLanguage !== OSK_LANGUAGE_JAPANESE &&
        this.currentKeyboardLanguage !== OSK_LANGUAGE_ENGLISH_FW
      ) {
        this.inputChars += " "
      } else {
        this.inputChars += "\u3000"
      }
    }

    this.EndDraw()

    this.WriteOutput(PSP_UTILITY_OSK_RESULT_CHANGED)
    return 0
  }

  PSPOskDialog.prototype.Shutdown = function (force) {
    if (this.GetStatus() !== SCE_UTILITY_STATUS_FINISHED && !force) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }
    PSPDialog_Shutdown(this, force)
    if (!force) {
      this.ChangeStatusShutdown(OSK_SHUTDOWN_DELAY_US)
    }
    return 0
  }

  // --- Core/Dialog/PSPNetconfDialog.cpp ---

  var NETCONF_CONNECT_APNET = 0
  var NETCONF_STATUS_APNET = 1
  var NETCONF_CONNECT_ADHOC = 2
  var NETCONF_CONNECT_APNET_LAST = 3
  var NETCONF_CREATE_ADHOC = 4
  var NETCONF_JOIN_ADHOC = 5

  // struct SceUtilityNetconfParam
  var NETCONF_SIZE = 0x44
  var NETCONF_netAction = 48 >> 2
  var NETCONF_NetconfData = 52 >> 2

  // Needs testing.
  var NET_INIT_DELAY_US = 200000
  var NET_SHUTDOWN_DELAY_US = 200000
  // Using 15 secs to match the timeout on Adhoc Server side
  var NET_CONNECT_TIMEOUT = 15000000

  // The clock of the computer, in microseconds: time_now_d() * 1000000.
  function dialog_Now() {
    return new Date().getTime() * 1000
  }

  // JS: there is no real network. Without the wireless switch (bEnableWlan,
  // false by default) the dialog says so and ends when it is cancelled, as in
  // PPSSPP. With it, it asks the functions of the network for a connection and
  // waits: nobody answers, and it can be cancelled. The list of groups to join
  // is left out.
  function PSPNetconfDialog(type) {
    PSPDialog.call(this, type)
    this.request = dialog_CopyRequest(0, 0, NETCONF_SIZE)
    this.requestAddr = 0
    this.connResult = -1
    this.startTime = 0
    this.showNoWlanNotice_ = false
  }

  dialog_Extend(PSPNetconfDialog, PSPDialog)

  PSPNetconfDialog.prototype.GetCommonParam = function () {
    return this.request.S32
  }

  PSPNetconfDialog.prototype.Init = function (paramAddr) {
    var check
    // Already running
    if (this.ReadStatus() !== SCE_UTILITY_STATUS_NONE) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }
    check = PSPDialog_CheckRequest(paramAddr, [0x38, 0x40, 0x44])
    if (check !== 0) {
      return check
    }
    if (!Memory_IsValid4AlignedAddress(paramAddr)) {
      return SCE_KERNEL_ERROR_BAD_ARGUMENT // untested, it's misaligned
    }
    this.request = dialog_CopyRequest(
      paramAddr,
      Memory_Read_U32(paramAddr),
      NETCONF_SIZE
    )
    this.requestAddr = paramAddr
    // Connected, unless it's cancelled.
    this.request.S32[DIALOG_result] = 0

    this.ChangeStatusInit(NET_INIT_DELAY_US)

    // Eat any keys pressed before the dialog inited.
    this.InitCommon()
    this.UpdateButtons()

    this.connResult = -1
    this.startTime = dialog_Now()
    this.showNoWlanNotice_ = !g_Config.bEnableWlan

    this.StartFade(true)
    return 0
  }

  // What the hexagon of the banner, the circle that turns and the logo of DNAS
  // are in PPSSPP: a square.
  // JS: it takes it from a part of its atlas that is of one color.
  function dialog_DrawSquare(dialog, x, y, w, h) {
    PPGeDrawRect(x, y, x + w, y + h, dialog.CalcFadedColor(0x5cffffff))
  }

  function dialog_DrawBanner(dialog, text) {
    var textStyle = dialog.FadedStyle(PPGeAlign_BOX_VCENTER, 0.6)
    PPGeDrawRect(0, 0, 480, 22, dialog.CalcFadedColor(0x65636358))
    textStyle.hasShadow = false
    // TODO: Draw a hexagon icon
    dialog_DrawSquare(dialog, 10, 5, 11, 10)
    PPGeDrawText(text, 31, 10, textStyle)
  }

  function dialog_DrawIndicator(dialog) {
    // TODO: Draw animated circle as processing indicator
    dialog_DrawSquare(dialog, 456, 248, 20, 20)
  }

  PSPNetconfDialog.prototype.Finish = function (result) {
    this.StartFade(false)
    this.ChangeStatus(SCE_UTILITY_STATUS_FINISHED, NET_SHUTDOWN_DELAY_US)
    if (result !== undefined) {
      this.request.S32[DIALOG_result] = result
    }
  }

  PSPNetconfDialog.prototype.UpdateNoWlan = function () {
    var cancelBtn = PSPDialog_GetCancelButton()
    var textStyle = this.FadedStyle(PPGeAlign_BOX_CENTER, 0.5)
    var buttonStyle = this.FadedStyle(PPGeAlign_BOX_LEFT, 0.5)

    PPGeDrawRect(0, 0, 480, 272, this.CalcFadedColor(0x63636363))
    dialog_DrawBanner(this, dialog_T("Network Connection"))
    PPGeDrawTextWrapped(
      dialog_T("WirelessSwitchOffError"),
      241,
      132,
      254,
      0,
      textStyle
    )
    PPGeDrawAtlasImage(
      cancelBtn === CTRL_CIRCLE ? "I_CIRCLE" : "I_CROSS",
      255,
      240,
      20,
      20,
      buttonStyle
    )
    PPGeDrawText(dialog_T("Cancel"), 285, 243, buttonStyle)

    // Let the Player read the message first.
    if (this.IsButtonPressed(cancelBtn)) {
      // TODO: When the dialog is aborted, does it really set the result to this?
      // It seems to make Phantasy Star Portable 2 happy, so it should be okay
      // for now.
      this.Finish(SCE_UTILITY_DIALOG_RESULT_ABORT)
    }
  }

  PSPNetconfDialog.prototype.UpdateApnet = function () {
    var state = NetApctl_GetState()
    PPGeDrawRect(0, 0, 480, 272, this.CalcFadedColor(0xc0c8b2ac))
    dialog_DrawBanner(this, dialog_T("Network Connection"))
    dialog_DrawIndicator(this)

    if (
      state === PSP_NET_APCTL_STATE_GOT_IP ||
      state === PSP_NET_APCTL_STATE_GETTING_IP
    ) {
      this.DisplayMessage2(
        dialog_T("ObtainingIP"),
        dialog_T("ConnectionName"),
        netApctlInfo.name,
        "SSID",
        netApctlInfo.ssid
      )
    } else {
      // Skipping the Select Connection screen since we only have 1 fake profile
      this.DisplayMessage2(
        dialog_T("ConnectingAP"),
        dialog_T("ConnectionName"),
        netApctlInfo.name,
        "SSID",
        netApctlInfo.ssid
      )
    }
    this.DisplayButtons(DS_BUTTON_CANCEL, dialog_T("Cancel"))

    // The Netconf dialog stays visible until the network reaches the state
    // PSP_NET_APCTL_STATE_GOT_IP.
    if (state === PSP_NET_APCTL_STATE_GOT_IP) {
      if (this.pendingStatus !== SCE_UTILITY_STATUS_FINISHED) {
        this.Finish()
      }
    } else if (state === PSP_NET_APCTL_STATE_DISCONNECTED) {
      // When connecting with infrastructure, simulate a connection using the
      // first network configuration entry.
      if (this.connResult < 0) {
        this.connResult = sceNetApctlConnect(1)
      }
    }

    // There's a Cancel button, so let it work if the connection doesn't come.
    if (
      this.pendingStatus !== SCE_UTILITY_STATUS_FINISHED &&
      this.IsButtonPressed(this.cancelButtonFlag)
    ) {
      this.Finish(SCE_UTILITY_DIALOG_RESULT_ABORT)
      // Or the connect started above would carry on, and the game find itself
      // connected.
      if (this.connResult >= 0) {
        sceNetApctlDisconnect()
        this.connResult = -1
      }
    }
  }

  PSPNetconfDialog.prototype.UpdateAdhoc = function () {
    var netAction = this.request.S32[NETCONF_netAction]
    var netconfData = this.request.S32[NETCONF_NetconfData]
    var state = NetAdhocctl_GetState()
    var timedout =
      state === ADHOCCTL_STATE_DISCONNECTED &&
      dialog_Now() - this.startTime > NET_CONNECT_TIMEOUT

    PPGeDrawRect(0, 0, 480, 272, this.CalcFadedColor(0xc0c8b2ac))
    dialog_DrawBanner(this, dialog_T("Network Connection"))
    dialog_DrawIndicator(this)

    if (timedout) {
      this.DisplayMessage2(
        dialog_T("InternalError") + "\n(" + hex8(this.connResult) + ")"
      )
      this.DisplayButtons(DS_BUTTON_CANCEL, dialog_T("Back"))
    } else {
      this.DisplayMessage2(
        dialog_T("ConnectingPleaseWait"),
        dialog_T("Channel:") + " Auto"
      )

      // Only Join mode is showing Cancel button on KHBBS and the button will
      // fade out before the dialog is fading out, probably because it's already
      // connected thus can't be canceled anymore
      if (netAction === NETCONF_JOIN_ADHOC) {
        this.DisplayButtons(DS_BUTTON_CANCEL, dialog_T("Cancel"))
      }

      // KHBBS will first enter the arena using NETCONF_CONNECT_ADHOC (auto-create
      // group when not exist yet?), but when the event started the event's
      // creator use NETCONF_CREATE_ADHOC while the joining players use
      // NETCONF_JOIN_ADHOC
      if (
        Memory_IsValidAddress(netconfData) &&
        state === ADHOCCTL_STATE_DISCONNECTED &&
        netAction !== NETCONF_JOIN_ADHOC &&
        this.connResult < 0
      ) {
        // The groupName is the first member.
        if (netAction === NETCONF_CREATE_ADHOC) {
          this.connResult = sceNetAdhocctlCreate(netconfData)
        } else {
          this.connResult = sceNetAdhocctlConnect(netconfData)
        }
      }
    }

    // The Netconf dialog stays visible until the network reaches the state
    // ADHOCCTL_STATE_CONNECTED.
    if (state === ADHOCCTL_STATE_CONNECTED) {
      // Checking pendingStatus to make sure ChangeStatus not to continously
      // extending the delay ticks on every call for eternity
      if (this.pendingStatus !== SCE_UTILITY_STATUS_FINISHED) {
        this.Finish()
      }
    }

    if (
      (netAction === NETCONF_JOIN_ADHOC || timedout) &&
      this.IsButtonPressed(this.cancelButtonFlag)
    ) {
      this.Finish(SCE_UTILITY_DIALOG_RESULT_ABORT)
    }
  }

  PSPNetconfDialog.prototype.Update = function (animSpeed) {
    var netAction = this.request.S32[NETCONF_netAction]
    if (this.ReadStatus() !== SCE_UTILITY_STATUS_RUNNING) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }

    this.UpdateButtons()
    this.UpdateCommon()

    // It seems JPCSP doesn't check for NETCONF_STATUS_APNET
    if (
      netAction === NETCONF_CONNECT_APNET ||
      netAction === NETCONF_STATUS_APNET ||
      netAction === NETCONF_CONNECT_APNET_LAST
    ) {
      this.UpdateFade(animSpeed)
      this.StartDraw()
      if (this.showNoWlanNotice_) {
        this.UpdateNoWlan()
      } else {
        this.UpdateApnet()
      }
      this.EndDraw()
    } else if (
      netAction === NETCONF_CONNECT_ADHOC ||
      netAction === NETCONF_CREATE_ADHOC ||
      netAction === NETCONF_JOIN_ADHOC
    ) {
      this.UpdateFade(animSpeed)
      this.StartDraw()
      this.UpdateAdhoc()
      this.EndDraw()
    } else if (this.pendingStatus !== SCE_UTILITY_STATUS_FINISHED) {
      // Nothing would ever finish it.
      ERROR_LOG("sceUtility", "Netconf: unknown action %d", netAction)
      this.ChangeStatus(SCE_UTILITY_STATUS_FINISHED, 0)
      this.request.S32[DIALOG_result] = SCE_UTILITY_DIALOG_RESULT_ABORT
    }

    if (
      (this.ReadStatus() === SCE_UTILITY_STATUS_FINISHED ||
        this.pendingStatus === SCE_UTILITY_STATUS_FINISHED) &&
      Memory_IsValidAddress(this.requestAddr)
    ) {
      Memory_MemcpyFrom(
        this.requestAddr,
        this.request.U8.subarray(0, this.request.S32[DIALOG_size])
      )
    }
    return 0
  }

  PSPNetconfDialog.prototype.Shutdown = function (force) {
    if (this.ReadStatus() !== SCE_UTILITY_STATUS_FINISHED && !force) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }
    PSPDialog_Shutdown(this, force)
    if (!force) {
      this.ChangeStatusShutdown(NET_SHUTDOWN_DELAY_US)
    }
    return 0
  }

  // --- Core/Dialog/PSPGamedataInstallDialog.cpp ---

  // struct SceUtilityGamedataInstallParam, in bytes
  var INSTALL_SIZE = 1432
  var INSTALL_mode = 48
  var INSTALL_gameName = 52
  var INSTALL_dataName = 68
  var INSTALL_sfoTitle = 88
  var INSTALL_sfoSavedataTitle = 216
  var INSTALL_sfoDetail = 344
  var INSTALL_sfoParentalLevel = 1368
  var INSTALL_progress = 1372
  var INSTALL_unknownResult1 = 1376
  var INSTALL_unknownResult2 = 1380

  // Guesses.
  var GAMEDATA_INIT_DELAY_US = 200000
  var GAMEDATA_SHUTDOWN_DELAY_US = 2000
  var GAMEDATA_BYTES_PER_READ = 32768
  // If this is too high, some games (e.g. Senjou no Valkyria 3) will lag.
  var GAMEDATA_READS_PER_UPDATE = 20

  var PSP_UTILITY_GAMEDATA_MODE_SHOW_PROGRESS = 1

  function PSPGamedataInstallDialog(type) {
    PSPDialog.call(this, type)
    this.request = dialog_CopyRequest(0, 0, INSTALL_SIZE)
    this.param = 0
    this.inFileNames = []
    this.numFiles = 0
    this.readFiles = 0
    this.allFilesSize = 0 // use this to calculate progress value.
    this.allReadSize = 0 // use this to calculate progress value.
    this.progressValue = 0
    this.currentInputFile = 0
    this.currentInputBytesLeft = 0
    this.currentOutputFile = 0
  }

  dialog_Extend(PSPGamedataInstallDialog, PSPDialog)

  // TODO: Manage status correctly.
  PSPGamedataInstallDialog.prototype.UseAutoStatus = function () {
    return true
  }

  PSPGamedataInstallDialog.prototype.Init = function (paramAddr) {
    var check
    var files
    var i
    if (this.GetStatus() !== SCE_UTILITY_STATUS_NONE) {
      ERROR_LOG(
        "sceUtility",
        "A game install request is already running, not starting a new one"
      )
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }

    check = PSPDialog_CheckRequest(paramAddr, [1424, 1432])
    if (check !== 0) {
      ERROR_LOG(
        "sceUtility",
        "sceGamedataInstallInitStart: bad request at %08x: %08x",
        paramAddr,
        check
      )
      return check
    }

    this.param = paramAddr
    this.inFileNames = []
    this.allFilesSize = 0
    files = pspFileSystem_GetDirListing("disc0:/PSP_GAME/INSDIR")
    for (i = 0; i < files.length; i++) {
      this.inFileNames.push(files[i].name)
      this.allFilesSize += pspFileSystem_GetFileInfo(
        "disc0:/PSP_GAME/INSDIR/" + files[i].name
      ).size
    }
    this.numFiles = this.inFileNames.length
    this.readFiles = 0
    this.progressValue = 0
    this.allReadSize = 0
    this.currentInputFile = 0
    this.currentOutputFile = 0

    if (this.allFilesSize === 0) {
      ERROR_LOG("sceUtility", "Game install with no files / data")
      return -1
    }

    // Only copy the right size to support different request format
    this.request = dialog_CopyRequest(
      paramAddr,
      Memory_Read_U32(paramAddr),
      INSTALL_SIZE
    )
    this.InitCommon()

    this.ChangeStatusInit(GAMEDATA_INIT_DELAY_US)
    return 0
  }

  PSPGamedataInstallDialog.prototype.Update = function () {
    var mode
    if (this.GetStatus() !== SCE_UTILITY_STATUS_RUNNING) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }

    mode = Memory_Read_U32(this.param + INSTALL_mode)
    if (mode >= 2) {
      Memory_Write_U32(
        SCE_ERROR_UTILITY_GAMEDATA_INVALID_MODE,
        this.param + DIALOG_result * 4
      )
      this.ChangeStatus(SCE_UTILITY_STATUS_FINISHED, 0)
      WARN_LOG(
        "sceUtility",
        "sceUtilityGamedataInstallUpdate: invalid mode %d",
        mode
      )
      return 0
    }

    this.UpdateCommon()

    // TODO: param->mode == 1 should show a prompt to confirm, then a progress
    // bar. Any other mode (i.e. 0 or negative) should proceed and show no UI.

    // TODO: This should return error codes in some cases, like write failure.

    if (this.readFiles < this.numFiles) {
      if (this.currentInputFile !== 0 && this.currentOutputFile !== 0) {
        // Continue copying, this will close once done automatically.
        this.CopyCurrentFileData()
      } else {
        this.OpenNextFile()
      }

      this.UpdateProgress()
    } else {
      this.WriteSfoFile()

      // TODO: What is this?  Should one of these update per file or anything?
      Memory_Write_U32(this.readFiles, this.param + INSTALL_unknownResult1)
      Memory_Write_U32(this.readFiles, this.param + INSTALL_unknownResult2)

      this.ChangeStatus(SCE_UTILITY_STATUS_FINISHED, 0)
    }
    return 0
  }

  PSPGamedataInstallDialog.prototype.OpenNextFile = function () {
    var name = this.inFileNames[this.readFiles]
    var inputFileName = "disc0:/PSP_GAME/INSDIR/" + name
    var outputFileName = this.GetGameDataInstallFileName(name)

    this.currentInputFile = pspFileSystem_OpenFile(
      inputFileName,
      FILEACCESS_READ
    )
    if (this.currentInputFile < 0) {
      // TODO: Generate an error code?
      ERROR_LOG("sceUtility", "Unable to read from install file: %s", name)
      this.readFiles++
      this.currentInputFile = 0
      return
    }
    this.currentOutputFile = pspFileSystem_OpenFile(
      outputFileName,
      FILEACCESS_WRITE | FILEACCESS_CREATE | FILEACCESS_TRUNCATE
    )
    if (this.currentOutputFile < 0) {
      // TODO: Generate an error code?
      ERROR_LOG("sceUtility", "Unable to write to install file: %s", name)
      pspFileSystem_CloseFile(this.currentInputFile)
      this.currentInputFile = 0
      this.currentOutputFile = 0
      this.readFiles++
      return
    }

    this.currentInputBytesLeft = pspFileSystem_GetFileInfo(inputFileName).size
  }

  PSPGamedataInstallDialog.prototype.CopyCurrentFileData = function () {
    var buffer = new Uint8Array(GAMEDATA_BYTES_PER_READ)
    var bytesToRead
    var readSize
    var i
    for (i = 0; i < GAMEDATA_READS_PER_UPDATE; i++) {
      if (this.currentInputBytesLeft <= 0) {
        break
      }

      bytesToRead = Math.min(
        GAMEDATA_BYTES_PER_READ,
        this.currentInputBytesLeft
      )
      readSize = pspFileSystem_ReadFile(
        this.currentInputFile,
        buffer,
        bytesToRead
      )
      if (readSize > 0) {
        pspFileSystem_WriteFile(this.currentOutputFile, buffer, readSize)
        this.currentInputBytesLeft -= readSize
        this.allReadSize += readSize
      } else {
        // Shorter than it said, or a read error. Move on rather than retry it
        // forever.
        ERROR_LOG(
          "sceUtility",
          "Install file %s ended %d bytes early",
          this.inFileNames[this.readFiles],
          this.currentInputBytesLeft
        )
        this.currentInputBytesLeft = 0
        break
      }
    }

    if (this.currentInputBytesLeft <= 0) {
      this.CloseCurrentFile()
    }
  }

  PSPGamedataInstallDialog.prototype.CloseCurrentFile = function () {
    pspFileSystem_CloseFile(this.currentOutputFile)
    this.currentOutputFile = 0
    pspFileSystem_CloseFile(this.currentInputFile)
    this.currentInputFile = 0
    this.readFiles++
  }

  PSPGamedataInstallDialog.prototype.WriteSfoFile = function () {
    var sfoFile = new ParamSFOData()
    var sfopath = this.GetGameDataInstallFileName("PARAM.SFO")
    var data = pspFileSystem_ReadEntireFile(sfopath, false, 1024 * 1024)
    var b = this.request.U8
    var handle
    if (data) {
      sfoFile.ReadSFO(data)
    }

    // Update based on the just-saved data.
    sfoFile.SetValue("TITLE", dialog_FixedString(b, INSTALL_sfoTitle, 128), 128)
    sfoFile.SetValue(
      "SAVEDATA_TITLE",
      dialog_FixedString(b, INSTALL_sfoSavedataTitle, 128),
      128
    )
    sfoFile.SetValue(
      "SAVEDATA_DETAIL",
      dialog_FixedString(b, INSTALL_sfoDetail, 1024),
      1024
    )
    sfoFile.SetValue("PARENTAL_LEVEL", b[INSTALL_sfoParentalLevel], 4)
    // TODO: Verify category.
    sfoFile.SetValue("CATEGORY", "MS", 4)
    sfoFile.SetValue("SAVEDATA_DIRECTORY", this.GetDirectory(), 64)

    data = sfoFile.WriteSFO()
    handle = pspFileSystem_OpenFile(
      sfopath,
      FILEACCESS_WRITE | FILEACCESS_CREATE | FILEACCESS_TRUNCATE
    )
    if (handle >= 0) {
      pspFileSystem_WriteFile(handle, data, data.length)
      pspFileSystem_CloseFile(handle)
    }
  }

  PSPGamedataInstallDialog.prototype.Abort = function () {
    var status = this.ReadStatus()
    if (
      status === SCE_UTILITY_STATUS_NONE ||
      status === SCE_UTILITY_STATUS_SHUTDOWN
    ) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }
    Memory_Write_U32(1, this.param + DIALOG_result * 4)

    // TODO: Delete the files or anything?
    return PSPDialog_Shutdown(this, false)
  }

  PSPGamedataInstallDialog.prototype.Shutdown = function (force) {
    if (this.GetStatus() !== SCE_UTILITY_STATUS_FINISHED && !force) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }
    return PSPDialog_Shutdown(this, force)
  }

  PSPGamedataInstallDialog.prototype.GetDirectory = function () {
    var b = this.request.U8
    return (
      dialog_FixedString(b, INSTALL_gameName, 13) +
      dialog_FixedString(b, INSTALL_dataName, 20)
    )
  }

  PSPGamedataInstallDialog.prototype.GetGameDataInstallFileName = function (
    filename
  ) {
    var path = "ms0:/PSP/SAVEDATA/" + this.GetDirectory() + "/"
    if (!pspFileSystem_GetFileInfo(path).exists) {
      pspFileSystem_MkDir(path)
    }
    return path + filename
  }

  PSPGamedataInstallDialog.prototype.UpdateProgress = function () {
    // Update progress bar(if there is).
    // We only should update progress[0] here as the max progress value is 100.
    if (this.allFilesSize !== 0) {
      this.progressValue = Math.floor(
        (this.allReadSize * 100) / this.allFilesSize
      )
    } else {
      this.progressValue = 100
    }

    if (
      Memory_Read_U32(this.param + INSTALL_mode) ===
      PSP_UTILITY_GAMEDATA_MODE_SHOW_PROGRESS
    ) {
      this.RenderProgress(this.progressValue)
    }

    Memory_Write_U32(this.progressValue, this.param + INSTALL_progress)
  }

  PSPGamedataInstallDialog.prototype.RenderProgress = function (percentage) {
    var barWidth = 380
    var barX = (480 - barWidth) / 2
    var barWidthDone = (barWidth * percentage) / 100
    var barH = 10
    var barY = 272 / 2 - barH / 2

    this.StartDraw()
    PPGeDrawRect(
      barX - 3,
      barY - 3,
      barX + barWidth + 3,
      barY + barH + 3,
      0x30000000
    )
    PPGeDrawRect(barX, barY, barX + barWidth, barY + barH, 0xff707070)
    PPGeDrawRect(barX, barY, barX + barWidthDone, barY + barH, 0xffe0e0e0)

    this.fadeValue = 255
    PPGeDrawText(
      dialog_T("Installing..."),
      480 / 2,
      barY + barH + 10,
      this.FadedStyle(PPGeAlign_BOX_HCENTER, 0.6)
    )
    this.EndDraw()
  }

  // --- Core/Dialog/PSPPlaceholderDialog.cpp ---

  // Rough guesses, like the other dialogs'.
  var PLACEHOLDER_INIT_DELAY_US = 200000
  var PLACEHOLDER_SHUTDOWN_DELAY_US = 2000

  // The common part of a request that stays in the memory of the PSP.
  function dialog_ParamsInMemory(address) {
    var o
    if (!Memory_IsValidAddress(address)) {
      return null
    }
    o = Memory_Offset(address) >> 2
    return HEAP32.subarray(o, o + 12)
  }

  function PSPPlaceholderDialog(type) {
    PSPDialog.call(this, type)
    this.params_ = 0
  }

  dialog_Extend(PSPPlaceholderDialog, PSPDialog)

  PSPPlaceholderDialog.prototype.GetCommonParam = function () {
    return dialog_ParamsInMemory(this.params_)
  }

  PSPPlaceholderDialog.prototype.Init = function (paramAddr) {
    var check
    if (this.ReadStatus() !== SCE_UTILITY_STATUS_NONE) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }
    // The request sizes a PSP accepts for GameSharing.
    check =
      this.DialogType() === UtilityDialogType_GAMESHARING
        ? PSPDialog_CheckRequest(paramAddr, [0x50, 0x54, 0x64])
        : 0
    if (check !== 0) {
      return check
    }
    if (!Memory_IsValidRange(paramAddr, DIALOG_COMMON_SIZE)) {
      return SCE_KERNEL_ERROR_BAD_ARGUMENT
    }
    this.params_ = paramAddr

    this.ChangeStatusInit(PLACEHOLDER_INIT_DELAY_US)
    this.InitCommon()
    return 0
  }

  PSPPlaceholderDialog.prototype.Update = function () {
    var params
    if (this.ReadStatus() !== SCE_UTILITY_STATUS_RUNNING) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }
    params = this.GetCommonParam()
    if (params) {
      params[DIALOG_result] = SCE_UTILITY_DIALOG_RESULT_CANCEL
    }
    this.ChangeStatus(SCE_UTILITY_STATUS_FINISHED, 0)
    return 0
  }

  PSPPlaceholderDialog.prototype.Shutdown = function (force) {
    if (this.ReadStatus() !== SCE_UTILITY_STATUS_FINISHED && !force) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }
    PSPDialog_Shutdown(this, force)
    if (!force) {
      this.ChangeStatusShutdown(PLACEHOLDER_SHUTDOWN_DELAY_US)
    }
    return 0
  }

  // --- Core/Dialog/PSPScreenshotDialog.cpp ---

  // enum SceUtilityScreenshotType
  var SCE_UTILITY_SCREENSHOT_TYPE_GUI = 0
  var SCE_UTILITY_SCREENSHOT_TYPE_AUTO = 1
  var SCE_UTILITY_SCREENSHOT_TYPE_SAVE = 2
  var SCE_UTILITY_SCREENSHOT_TYPE_VIEW = 3
  // Names are just guesses based on status value behavior.
  var SCE_UTILITY_SCREENSHOT_TYPE_CONT_START = 100
  var SCE_UTILITY_SCREENSHOT_TYPE_CONT_FINISH = 101
  var SCE_UTILITY_SCREENSHOT_TYPE_CONT_STOP = 102

  var SCE_UTILITY_SCREENSHOTDIALOG_SIZE_V1 = 436
  var SCE_UTILITY_SCREENSHOTDIALOG_SIZE_V2 = 928
  var SCE_UTILITY_SCREENSHOTDIALOG_SIZE_V3 = 932

  function PSPScreenshotDialog(type) {
    PSPDialog.call(this, type)
    this.mode = 0
    this.params_ = 0
  }

  dialog_Extend(PSPScreenshotDialog, PSPDialog)

  PSPScreenshotDialog.prototype.GetCommonParam = function () {
    return dialog_ParamsInMemory(this.params_)
  }

  PSPScreenshotDialog.prototype.UseAutoStatus = function () {
    return true
  }

  PSPScreenshotDialog.prototype.Init = function (paramAddr) {
    var check
    // Already running
    if (
      this.ReadStatus() !== SCE_UTILITY_STATUS_NONE &&
      this.ReadStatus() !== SCE_UTILITY_STATUS_SHUTDOWN
    ) {
      ERROR_LOG("HLE", "sceUtilityScreenshotInitStart: invalid status")
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }

    check = PSPDialog_CheckRequest(paramAddr, [
      SCE_UTILITY_SCREENSHOTDIALOG_SIZE_V1,
      SCE_UTILITY_SCREENSHOTDIALOG_SIZE_V2,
      SCE_UTILITY_SCREENSHOTDIALOG_SIZE_V3,
    ])
    if (check !== 0) {
      ERROR_LOG("HLE", "sceUtilityScreenshotInitStart: %08x", check)
      return check
    }
    this.params_ = paramAddr

    this.mode = Memory_Read_U32(paramAddr + 48)
    this.ChangeStatus(SCE_UTILITY_STATUS_INITIALIZE, 0)
    this.InitCommon()
    return 0
  }

  PSPScreenshotDialog.prototype.Update = function () {
    var status = this.ReadStatus()
    if (status === SCE_UTILITY_STATUS_NONE) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }
    this.UpdateCommon()
    if (status === SCE_UTILITY_STATUS_INITIALIZE) {
      this.ChangeStatus(SCE_UTILITY_STATUS_RUNNING, 0)
    } else if (status === SCE_UTILITY_STATUS_RUNNING) {
      if (this.mode === SCE_UTILITY_SCREENSHOT_TYPE_CONT_START) {
        this.ChangeStatus(SCE_UTILITY_STATUS_SCREENSHOT_UNKNOWN, 0)
      } else {
        this.ChangeStatus(SCE_UTILITY_STATUS_FINISHED, 0)
      }
    } else if (status === SCE_UTILITY_STATUS_FINISHED) {
      this.ChangeStatus(SCE_UTILITY_STATUS_SHUTDOWN, 0)
    }
    return 0
  }

  PSPScreenshotDialog.prototype.Shutdown = function (force) {
    // TODO: Only from FINISHED, like the other dialogs? Update moves on to
    // SHUTDOWN by itself here.
    if (!force && this.ReadStatus() === SCE_UTILITY_STATUS_NONE) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }
    return PSPDialog_Shutdown(this, force)
  }

  PSPScreenshotDialog.prototype.ContStart = function () {
    if (this.ReadStatus() !== SCE_UTILITY_STATUS_SCREENSHOT_UNKNOWN) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }
    // Check with JPCSPTrace log of Dream Club Portable
    this.ChangeStatus(SCE_UTILITY_STATUS_FINISHED, 0)
    return 0
  }

  // --- Core/Dialog/PSPNpSigninDialog.cpp ---

  var NPSIGNIN_SIZE = 0x40
  var NPSIGNIN_npSigninStatus = 48 >> 2

  // Needs testing.
  var NP_INIT_DELAY_US = 200000
  var NP_SHUTDOWN_DELAY_US = 501000
  // faked delay to simulate signin process to give chance for players to read
  // the text on the dialog
  var NP_RUNNING_DELAY_US = 1000000

  function PSPNpSigninDialog(type) {
    PSPDialog.call(this, type)
    this.request = dialog_CopyRequest(0, 0, NPSIGNIN_SIZE)
    this.requestAddr = 0
    this.step = 0
    this.startTime = 0
  }

  dialog_Extend(PSPNpSigninDialog, PSPDialog)

  PSPNpSigninDialog.prototype.GetCommonParam = function () {
    return this.request.S32
  }

  PSPNpSigninDialog.prototype.Init = function (paramAddr) {
    var check
    // Already running
    if (this.ReadStatus() !== SCE_UTILITY_STATUS_NONE) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }
    check = PSPDialog_CheckRequest(paramAddr, [NPSIGNIN_SIZE])
    if (check !== 0) {
      return check
    }
    if (!Memory_IsValid4AlignedAddress(paramAddr)) {
      return SCE_KERNEL_ERROR_BAD_ARGUMENT // untested, it's misaligned
    }
    this.request = dialog_CopyRequest(paramAddr, NPSIGNIN_SIZE, NPSIGNIN_SIZE)
    this.requestAddr = paramAddr
    // An output. Update does nothing unless it's NONE, so a game that reuses its
    // struct would hang.
    this.request.S32[NPSIGNIN_npSigninStatus] = NP_SIGNIN_STATUS_NONE

    this.ChangeStatusInit(NP_INIT_DELAY_US)

    // Eat any keys pressed before the dialog inited.
    this.UpdateButtons()
    this.InitCommon()

    this.startTime = dialog_Now()
    this.step = 0

    this.StartFade(true)
    return 0
  }

  PSPNpSigninDialog.prototype.Update = function (animSpeed) {
    var words = this.request.S32
    var elapsed = dialog_Now() - this.startTime
    if (this.ReadStatus() !== SCE_UTILITY_STATUS_RUNNING) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }

    this.UpdateButtons()
    this.UpdateCommon()

    if (words[NPSIGNIN_npSigninStatus] === NP_SIGNIN_STATUS_NONE) {
      this.UpdateFade(animSpeed)
      this.StartDraw()

      PPGeDrawRect(0, 0, 480, 272, this.CalcFadedColor(0xc0c8b2ac))
      dialog_DrawBanner(this, dialog_T("Sign In"))
      dialog_DrawIndicator(this)

      // DNAS dialog
      if (this.step >= 2 && elapsed > NP_RUNNING_DELAY_US) {
        // TODO: Draw OpenDNAS logo
        dialog_DrawSquare(this, 416, 22, 64, 64)
        this.DisplayMessage2(dialog_T("PleaseWait"))
        this.step++
      } else {
        // Skipping the Select Connection screen since we only have 1 fake
        // profile
        this.DisplayMessage2(dialog_T("SigninPleaseWait"))
      }
      this.DisplayButtons(DS_BUTTON_CANCEL, dialog_T("Cancel"))

      if (this.step >= 2 && elapsed > NP_RUNNING_DELAY_US * 2) {
        if (this.pendingStatus !== SCE_UTILITY_STATUS_FINISHED) {
          this.StartFade(false)
          this.ChangeStatus(SCE_UTILITY_STATUS_FINISHED, NP_SHUTDOWN_DELAY_US)
          this.step++
        }
      } else if (this.step === 1 && elapsed > NP_RUNNING_DELAY_US) {
        // Switch to the next message (with DNAS logo)
        this.StartFade(true)
        this.step++
      } else if (this.step === 0) {
        this.step++
      }

      if (this.IsButtonPressed(this.cancelButtonFlag)) {
        this.StartFade(false)
        this.ChangeStatus(SCE_UTILITY_STATUS_FINISHED, NP_SHUTDOWN_DELAY_US)
        words[DIALOG_result] = SCE_UTILITY_DIALOG_RESULT_ABORT
        words[NPSIGNIN_npSigninStatus] = NP_SIGNIN_STATUS_CANCELED
      }

      this.EndDraw()
    }

    if (
      (this.ReadStatus() === SCE_UTILITY_STATUS_FINISHED ||
        this.pendingStatus === SCE_UTILITY_STATUS_FINISHED) &&
      words[NPSIGNIN_npSigninStatus] !== NP_SIGNIN_STATUS_CANCELED
    ) {
      npSigninState = NP_SIGNIN_STATUS_SUCCESS
      __RtcTimeOfDay(npSigninTimestamp)
      words[NPSIGNIN_npSigninStatus] = npSigninState
    }
    return 0
  }

  PSPNpSigninDialog.prototype.Shutdown = function (force) {
    if (this.ReadStatus() !== SCE_UTILITY_STATUS_FINISHED && !force) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }
    PSPDialog_Shutdown(this, force)
    if (!force) {
      this.ChangeStatusShutdown(NP_SHUTDOWN_DELAY_US)
    }

    // FIXME: This should probably be done within FinishShutdown to prevent some
    // games (ie. UNO) from progressing further while the Dialog is still being
    // faded-out.
    if (Memory_IsValidAddress(this.requestAddr)) {
      Memory_MemcpyFrom(this.requestAddr, this.request.U8)
    }
    return 0
  }

  // --- Core/Dialog/PSPHtmlViewerDialog.cpp ---

  // Guesses. The real browser takes much longer to come up.
  var HTMLVIEWER_INIT_DELAY_US = 200000
  var HTMLVIEWER_SHUTDOWN_DELAY_US = 40000

  // struct SceUtilityHtmlViewerParam, in bytes
  var HTMLVIEWER_initialUrl = 64
  var HTMLVIEWER_options = 76
  var HTMLVIEWER_homeUrl = 104

  // From sceUtility_Driver's InitStart for the HtmlViewer, firmware 6.61: the
  // request size says which firmware's layout it is: 0x70, 0x78 and 0x80 are
  // 2.00 to 2.60, 0x98, 0xA4 and 0xA8 2.70 to 3.00. The working memory it
  // allocates for the browser depends on that and on bit 0x400 of options.
  function dialog_HtmlViewerWorkSize(size, options) {
    return size >= 0x98 && options & 0x400 ? 0x480000 : 0x380000
  }

  // Only plain web addresses get handed to the host: printable ASCII.
  function dialog_IsWebUrl(url) {
    return /^https?:\/\/[!-~]*$/i.test(url)
  }

  // Stands in for the PSP's web browser: shows the URL the game wants to open
  // and offers to open it in the host's browser instead.
  //
  // On a PSP the HtmlViewer has its own state, apart from the other dialogs: it
  // doesn't wait for them, and they don't wait for it
  // (utility/dialog/htmlviewer).
  function PSPHtmlViewerDialog(type) {
    PSPDialog.call(this, type)
    this.params_ = 0
    this.url_ = ""
    this.workMemory_ = 0
    this.started_ = false
  }

  dialog_Extend(PSPHtmlViewerDialog, PSPDialog)

  PSPHtmlViewerDialog.prototype.GetCommonParam = function () {
    return dialog_ParamsInMemory(this.params_)
  }

  PSPHtmlViewerDialog.prototype.LocksVolatileMemory = function () {
    return false
  }

  // Until one has started, all the HtmlViewer calls return WRONG_TYPE.
  PSPHtmlViewerDialog.prototype.HasStarted = function () {
    return this.started_
  }

  PSPHtmlViewerDialog.prototype.Init = function (paramAddr) {
    var check
    var addr
    if (this.GetStatus() !== SCE_UTILITY_STATUS_NONE) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }
    check = PSPDialog_CheckRequest(paramAddr, [
      0x70, 0x78, 0x80, 0x98, 0xa4, 0xa8,
    ])
    if (check !== 0) {
      return check
    }

    addr = userMemory.Alloc(
      dialog_HtmlViewerWorkSize(
        Memory_Read_U32(paramAddr),
        Memory_Read_U32(paramAddr + HTMLVIEWER_options)
      ),
      false,
      "HtmlViewer"
    )
    if ((addr | 0) === -1) {
      return SCE_KERNEL_ERROR_MEMBLOCK_ALLOC_FAILED
    }
    this.workMemory_ = addr

    this.params_ = paramAddr
    this.url_ =
      Memory_GetString(Memory_Read_U32(paramAddr + HTMLVIEWER_initialUrl)) ||
      Memory_GetString(Memory_Read_U32(paramAddr + HTMLVIEWER_homeUrl)) ||
      ""
    this.started_ = true
    this.scrollPos_ = 0
    this.held_ = {}

    this.ChangeStatus(SCE_UTILITY_STATUS_INITIALIZE, 0)
    this.ChangeStatus(SCE_UTILITY_STATUS_RUNNING, HTMLVIEWER_INIT_DELAY_US)
    this.InitCommon()
    // Presses from before (like the one that opened this) mustn't open the page.
    this.UpdateButtons()
    this.StartFade(true)
    return 0
  }

  PSPHtmlViewerDialog.prototype.Update = function (animSpeed) {
    var hasUrl = dialog_IsWebUrl(this.url_)
    var canOpen = hasUrl && typeof window !== "undefined" && !!window.open
    var textStyle
    var params
    var done = false
    if (this.GetStatus() !== SCE_UTILITY_STATUS_RUNNING) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }

    this.UpdateButtons()
    this.UpdateCommon()
    this.UpdateFade(animSpeed)

    this.StartDraw()
    PPGeDrawRect(0, 0, 480, 272, this.CalcFadedColor(0xc0c8b2ac))
    if (hasUrl) {
      this.DisplayMessage2(
        dialog_T("The game wants to open a web page:") + "\n\n" + this.url_
      )
    } else {
      this.DisplayMessage2(
        dialog_T("The game wants to open a web page, but gave no address.")
      )
    }

    // Fixed buttons, whatever the game's confirm button is: X opens, O backs
    // out.
    textStyle = this.FadedStyle(PPGeAlign_BOX_LEFT, 0.55)
    if (canOpen) {
      PPGeDrawAtlasImage("I_CROSS", 183.5, 256, 11.5, 11.5, textStyle)
      PPGeDrawText(dialog_T("Open in browser"), 183.5 + 14.5, 252, textStyle)
    }
    PPGeDrawAtlasImage("I_CIRCLE", 321.5, 256, 11.5, 11.5, textStyle)
    PPGeDrawText(dialog_T("Back"), 321.5 + 14.5, 252, textStyle)

    if (canOpen && this.IsButtonPressed(CTRL_CROSS)) {
      window.open(this.url_, "_blank", "noopener")
      done = true
    } else if (this.IsButtonPressed(CTRL_CIRCLE)) {
      done = true
    }
    if (done) {
      // As if the player had browsed and then left the browser.
      params = this.GetCommonParam()
      if (params) {
        params[DIALOG_result] = 0
      }
      this.StartFade(false)
    }

    this.EndDraw()
    return 0
  }

  PSPHtmlViewerDialog.prototype.FreeWorkMemory = function () {
    if (this.workMemory_ !== 0) {
      userMemory.Free(this.workMemory_)
      this.workMemory_ = 0
    }
  }

  PSPHtmlViewerDialog.prototype.Shutdown = function (force) {
    if (this.ReadStatus() !== SCE_UTILITY_STATUS_FINISHED && !force) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }

    if (force) {
      // Only when the emulator shuts down, and user memory goes with it.
      this.workMemory_ = 0
      PSPDialog_Shutdown(this, true)
    } else {
      this.FreeWorkMemory()
      this.ChangeStatus(SCE_UTILITY_STATUS_SHUTDOWN, 0)
      this.ChangeStatus(SCE_UTILITY_STATUS_NONE, HTMLVIEWER_SHUTDOWN_DELAY_US)
    }
    return 0
  }
