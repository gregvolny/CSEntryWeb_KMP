#pragma once

#include "Host.h"
#include <zEngineF/PortableUserbar.h>


// The userbar of an application. The host draws it from what userbar.update gives, and the page runs
// a button's function with the engine's runUserbarFunction.

class WasmUserbar : public PortableUserbar
{
public:
    // returns the user-defined function of a button, if it has one, and records the button as the last one used
    UserFunctionArgumentEvaluator* GetFunctionForButton(size_t userbar_index);

protected:
    void OnDisplayOrItemChange() override;
};



// --------------------------------------------------------------------------
// inline implementations
// --------------------------------------------------------------------------

inline UserFunctionArgumentEvaluator* WasmUserbar::GetFunctionForButton(const size_t userbar_index)
{
    if( userbar_index >= m_items.size() )
        return nullptr;

    const PortableUserbarItem& item = m_items[userbar_index];

    m_lastActivatedItemId = item.id;

    if( item.action.has_value() && std::holds_alternative<std::unique_ptr<UserFunctionArgumentEvaluator>>(*item.action) )
        return std::get<std::unique_ptr<UserFunctionArgumentEvaluator>>(*item.action).get();

    return nullptr;
}


inline void WasmUserbar::OnDisplayOrItemChange()
{
    WebHost::TryCall("userbar.update", WebHost::Arguments(
        [&](JsonWriter& json_writer)
        {
            json_writer.Write("shown", m_shownState);

            json_writer.BeginArray("items");

            for( size_t i = 0; i < m_items.size(); ++i )
            {
                const PortableUserbarItem& item = m_items[i];

                json_writer.BeginObject()
                           .Write("index", static_cast<int>(i))
                           .Write("id", item.id)
                           .Write("text", item.text)
                           .Write("hasFunction", item.action.has_value() &&
                                                 std::holds_alternative<std::unique_ptr<UserFunctionArgumentEvaluator>>(*item.action))
                           .EndObject();
            }

            json_writer.EndArray();
        }));
}
