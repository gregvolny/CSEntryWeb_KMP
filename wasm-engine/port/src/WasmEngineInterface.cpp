#include "StdAfx.h"
#include "WasmEngineInterface.h"
#include "WasmApplicationInterface.h"
#include "WasmLocalFileServer.h"
#include "WasmUserbar.h"
#include <zToolsO/PortableFunctions.h>
#include <zHtml/UseHtmlDialogs.h>
#include <zBridgeO/NPff.h>
#include <zEntryO/CoreEntryPage.h>
#include <zLogicO/SymbolTable.h>
#include <engine/Entdrv.h>
#include <engine/IntDrive.h>
#include <engine/VarT.h>


namespace
{
    // The layout that the engine uses until the page sets another one with setEnvironment. The assets
    // (the system messages, the HTML dialogs and the example application) are packaged with the engine.
    // A page that keeps /csentry between visits keeps the applications, their data and the settings.
    constexpr const char* DefaultAssetsDirectory          = "/Assets";
    constexpr const char* DefaultTempDirectory            = "/tmp/";
    constexpr const char* DefaultCSEntryDirectory         = "/csentry";            // applications and data
    constexpr const char* DefaultInternalStorageDirectory = "/csentry/.settings";  // what the engine remembers
    constexpr const char* DefaultDownloadsDirectory       = "/csentry/downloads";


    void SetValue(const JsonNode& environment_node, const std::string_view key_sv, void (PlatformInterface::*setter)(std::string),
                  const bool ensure_directory_exists = true, const bool ensure_trailing_slash = false)
    {
        if( !environment_node.Contains(key_sv) )
            return;

        const JsonNode directory_node = environment_node.Get(key_sv);

        if( !directory_node.IsString() )
            return;

        std::string directory = directory_node.Get<std::string>();

        if( ensure_trailing_slash && !directory.empty() )
            directory = PortableFunctions::PathEnsureTrailingSlash(std::move(directory));

        // the engine reads and writes in these directories without creating them
        if( ensure_directory_exists && !directory.empty() )
            PortableFunctions::PathMakeDirectories(directory);

        (PlatformInterface::GetInstance()->*setter)(std::move(directory));
    }
}


WasmEngineInterface::WasmEngineInterface()
    :   m_applicationInterface(std::make_unique<WasmApplicationInterface>(this)),
        m_applicationOpen(false)
{
    InitializeCSProEnvironment();

    PlatformInterface* const platform_interface = PlatformInterface::GetInstance();

    platform_interface->SetApplicationInterface(m_applicationInterface.get());

    platform_interface->SetAssetsDirectory(DefaultAssetsDirectory);
    platform_interface->SetTempDirectory(DefaultTempDirectory);
    platform_interface->SetCSEntryDirectory(DefaultCSEntryDirectory);
    platform_interface->SetApplicationDirectory(DefaultCSEntryDirectory);
    platform_interface->SetExternalMemoryCardDirectory(DefaultCSEntryDirectory);
    platform_interface->SetInternalStorageDirectory(DefaultInternalStorageDirectory);
    platform_interface->SetDownloadsDirectory(DefaultDownloadsDirectory);

    // the engine reads and writes in these directories without creating them
    for( const char* const directory : { DefaultTempDirectory, DefaultCSEntryDirectory, DefaultInternalStorageDirectory, DefaultDownloadsDirectory } )
        PortableFunctions::PathMakeDirectories(directory);
}


WasmEngineInterface::~WasmEngineInterface()
{
    Cleanup();

    PlatformInterface::GetInstance()->SetApplicationInterface(nullptr);
}


WasmEngineInterface& WasmEngineInterface::GetInstance()
{
    // never destroyed: the engine lives for as long as the page does
    static WasmEngineInterface* const engine = new WasmEngineInterface();
    return *engine;
}


void WasmEngineInterface::SetEnvironment(const JsonNode& environment_node)
{
    if( !environment_node.IsObject() )
        throw CSProException("The environment has to be an object.");

    // (this is not a static function so that the directories are set after the engine has set its own)
    //
    // The engine reads the internal storage directory once, when it first opens its settings, so a page
    // that moves it has to do so before it uses the engine for anything else.
    SetValue(environment_node, "tempDirectory", &PlatformInterface::SetTempDirectory, true, true);
    SetValue(environment_node, "applicationDirectory", &PlatformInterface::SetApplicationDirectory);
    SetValue(environment_node, "csentryDirectory", &PlatformInterface::SetCSEntryDirectory);
    SetValue(environment_node, "externalMemoryCardDirectory", &PlatformInterface::SetExternalMemoryCardDirectory);
    SetValue(environment_node, "internalStorageDirectory", &PlatformInterface::SetInternalStorageDirectory);
    SetValue(environment_node, "assetsDirectory", &PlatformInterface::SetAssetsDirectory, false);
    SetValue(environment_node, "downloadsDirectory", &PlatformInterface::SetDownloadsDirectory);

    // the URL that the page serves the engine's files under; it can be set until the first file is asked for
    if( environment_node.Contains("fileServerBaseUrl") )
    {
        const JsonNode base_url_node = environment_node.Get("fileServerBaseUrl");

        if( base_url_node.IsString() )
            WasmLocalFileServer::SetBaseUrl(base_url_node.Get<std::string>());
    }
}


bool WasmEngineInterface::OpenApplication(const std::string& pff_path)
{
    // only one application is open at a time
    EndApplication();

    bool opened = false;

    try
    {
        opened = InitApplication(UTF8Convert::UTF8ToWide<CString>(pff_path));
    }

    catch(...)
    {
        // what was loaded is released, so that no part of a broken application stays in use
        try
        {
            Cleanup();
        }

        catch(...)
        {
        }

        throw;
    }

    if( !opened )
    {
        try
        {
            Cleanup();
        }

        catch(...)
        {
        }
    }

    m_applicationOpen = opened;

    // With HTML dialogs the engine sets up the operator ID itself, asking for it if the application wants
    // one and the PFF has none (CRunAplEntry::SetupOperatorId). Without them that is left to the place
    // where the engine runs, as in CSEntry for Android: the ID of the PFF is used until the page gives
    // another one (setOperatorId), which it does after asking the user when getAskOpIDFlag says to.
    if( opened && !UseHtmlDialogs() )
        SetOperatorId(GetPifFile()->GetOpID());

    return opened;
}


void WasmEngineInterface::EndApplication()
{
    if( !m_applicationOpen )
        return;

    // the flag is cleared first, so that an error while closing does not leave an application that looks open
    m_applicationOpen = false;

    OnStop();
    Cleanup();
}


CoreEntryPage* WasmEngineInterface::GoToField(const int field_symbol, const int index1, const int index2, const int index3)
{
    // The engine takes the number for the symbol of a field that a form has, and uses it without looking it
    // up first. A page gives the number that the case tree or a page gave it; any other number is refused.
    const Logic::SymbolTable& symbol_table = GetRunAplEntry()->GetEntryDriver()->getEngineAreaPtr()->GetSymbolTable();

    const bool symbol_exists = ( field_symbol >= static_cast<int>(Logic::SymbolTable::FirstValidSymbolIndex) &&
                                 static_cast<size_t>(field_symbol) < symbol_table.GetTableSize() );

    if( !symbol_exists || !symbol_table.GetAt(field_symbol).IsA(SymbolType::Variable) ||
        !assert_cast<const VART&>(symbol_table.GetAt(field_symbol)).IsInAForm() )
    {
        throw CSProException("No field of a form has the number %d.", field_symbol);
    }

    const int index[3] = { index1, index2, index3 };
    return CoreEntryEngineInterface::GoToField(field_symbol, index);
}


void WasmEngineInterface::RunUserbarFunction(const size_t userbar_index)
{
    // logic creates the userbar when it first uses it
    WasmUserbar* const userbar = dynamic_cast<WasmUserbar*>(GetUserbar());

    if( userbar == nullptr )
        return;

    UserFunctionArgumentEvaluator* const user_function_argument_evaluator = userbar->GetFunctionForButton(userbar_index);

    if( user_function_argument_evaluator != nullptr )
        ExecuteCallbackUserFunction(*user_function_argument_evaluator);
}
