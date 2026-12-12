package com.secret_tangyuan.inkdown;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // 插件要在桥建起来之前登记，否则前端找不到它
        registerPlugin(InferencePlugin.class);
        registerPlugin(ResourcesPlugin.class);
        registerPlugin(UpdatePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
