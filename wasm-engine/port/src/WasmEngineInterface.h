#pragma once

#include <zEntryO/CoreEntryEngineInterface.h>

class WasmApplicationInterface;


// The engine as the page uses it. There is one engine, created when it is first needed, and it has one
// application open at a time. The class adds to CSPro's entry interface what the Android version adds
// to it in its own subclass (AndroidEngineInterface).

class WasmEngineInterface : public CoreEntryEngineInterface
{
public:
    ~WasmEngineInterface();

    static WasmEngineInterface& GetInstance();

    // The directories that the engine uses, and the URL under which the page serves the engine's files.
    // Each key is optional:
    // { tempDirectory, applicationDirectory, csentryDirectory, externalMemoryCardDirectory,
    //   internalStorageDirectory, assetsDirectory, downloadsDirectory, fileServerBaseUrl }
    void SetEnvironment(const JsonNode& environment_node);

    // Opens an application, after closing the one that is open. A failed load leaves no application open.
    bool OpenApplication(const std::string& pff_path);

    bool IsApplicationOpen() const { return m_applicationOpen; }

    // stops the case that is being entered and closes the application
    void EndApplication();

    CoreEntryPage* GoToField(int field_symbol, int index1, int index2, int index3);

    // runs the function of a userbar button, if the button has one
    void RunUserbarFunction(size_t userbar_index);

private:
    WasmEngineInterface();

private:
    std::unique_ptr<WasmApplicationInterface> m_applicationInterface;
    bool m_applicationOpen;
};
