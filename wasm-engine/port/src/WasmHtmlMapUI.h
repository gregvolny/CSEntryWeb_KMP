#pragma once

#include <zMapping/HtmlMapUI.h>


// A map shown by the page. The map itself is one of CSPro's HTML map pages (html/mapping), which the host
// loads in a frame; the engine and the map page exchange JSON messages through the host.

class WasmHtmlMapUI : public HtmlMapUI
{
public:
    WasmHtmlMapUI(cs::non_null_shared_or_raw_ptr<const MappingProperties> mapping_properties);
    ~WasmHtmlMapUI();

    int GetMapId() const { return m_mapId; }

    // the host reports that the user closed the map
    void NotifyClosed();

    // the host passes on a message that the map page posted
    void NotifyWebMessageReceived(std::string_view message_sv);

    // IMapUI overrides
    bool Show() override;
    bool Hide() override;

    bool SaveSnapshot(const std::string& image_file_path) override;

    MapEvent WaitForEvent() override;

protected:
    // HtmlMapUI overrides
    bool IsMapShowing() override;

    void OnPostActionMessage(SharableString action_message_json) override;

    void OnNotifyEvent(std::unique_ptr<MapEvent> event) override;

    void OnSetWindowTitle(const std::string& title) override;

    bool OnShowCurrentLocation() override;
    void OnHideCurrentLocation() override;

private:
    int m_mapId;
    bool m_showing;
    bool m_waitingForMapEvent;
    std::deque<std::unique_ptr<MapEvent>> m_mapEvents;
};
